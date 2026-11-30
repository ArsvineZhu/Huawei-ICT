import { AppError, type AgentTask, type Storage } from "./storage";
import type { CaseQuery } from "../contracts";

type NexentEvent = { type: string; content?: unknown; conversation_id?: number; tool_name?: string; name?: string };
type AgentInput = CaseQuery & { query: string; taskId?: string; newTaskId?: string };
const toolNames = new Set([
  "evidence_search", "evidence_get", "fact_submit", "finance_review", "revision_preview", "finance_recompute",
  "ontology_propose", "ontology_assess", "knowledge_impact", "review_request",
]);

async function* events(stream: ReadableStream<Uint8Array>): AsyncGenerator<NexentEvent> {
  let buffer = "";
  const decoder = new TextDecoder();
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      yield JSON.parse(data);
    }
  }
  buffer += decoder.decode();
  if (buffer.startsWith("data:") && buffer.slice(5).trim() !== "[DONE]") yield JSON.parse(buffer.slice(5));
}

export class Nexent {
  private readonly pending = new Map<string, AbortController>();
  readonly agentName = Bun.env.NEXENT_AGENT_NAME || "finance_disclosure_review";
  private readonly key = Bun.env.NEXENT_API_KEY || "";
  private readonly base = (Bun.env.NEXENT_API_BASE || "http://127.0.0.1:5013/nb/v1").replace(/\/+$/, "");
  get configured() { return Boolean(this.key); }

  constructor(private readonly storage: Storage) {}

  taskContext(id: string) {
    const task = this.storage.task(id, true);
    if (!task || task.state !== "running") throw new AppError(403, "CONTEXT_EXPIRED", "请从工作台发起新一轮会话，取得有效的运行上下文。");
    return task;
  }

  async run(input: AgentInput) {
    if (!this.configured) throw new AppError(503, "NEXENT_NOT_CONFIGURED", "当前工作台尚未接入 Nexent 北向 API。");
    const previous = input.taskId && this.storage.task(input.taskId);
    if (input.taskId && (!previous || previous.caseId !== input.caseId || previous.asOf > input.asOf
      || (input.at !== undefined && (previous.at === undefined || BigInt(previous.at) > BigInt(input.at))))) {
      throw new AppError(404, "TASK_NOT_FOUND", "当前案例与知识日期下找不到该会话。");
    }
    if (previous && previous.state === "running") throw new AppError(409, "AGENT_BUSY", "当前会话还有一轮正在运行。");

    if (input.taskId && input.newTaskId) throw new AppError(400, "TASK_ID_AMBIGUOUS", "请选择新会话或继续已有会话。");
    if (input.newTaskId) {
      const registered = this.storage.task(input.newTaskId);
      if (registered) {
        if (registered.caseId !== input.caseId || registered.asOf !== input.asOf || registered.at !== input.at) {
          throw new AppError(409, "TASK_ID_USED", "该会话编号已被使用。");
        }
        return this.publicTask(registered);
      }
    }

    const runContextId = crypto.randomUUID();
    const turnId = crypto.randomUUID();
    const task: AgentTask = this.storage.writeTask({
      id: previous ? previous.id : input.newTaskId ?? crypto.randomUUID(), caseId: input.caseId, asOf: input.asOf, at: input.at,
      state: "running", turns: previous ? previous.turns + 1 : 1,
      conversationId: previous ? previous.conversationId : undefined,
      events: [], runContextId, turnId,
    });
    const abort = new AbortController();
    const deadline = AbortSignal.timeout(300_000);
    this.pending.set(task.id, abort);
    let answer: string | undefined;
    try {
      const remote = await fetch(this.base + "/chat/run", {
        method: "POST", signal: AbortSignal.any([abort.signal, deadline]),
        headers: { Authorization: "Bearer " + this.key, "Content-Type": "application/json", Accept: "text/event-stream",
          "X-Request-Id": turnId, "Idempotency-Key": turnId },
        body: JSON.stringify({
          agent_name: this.agentName, query: input.query, conversation_id: task.conversationId,
          metadata: { runContextId, caseId: task.caseId, asOf: task.asOf, at: task.at, taskId: task.id },
          meta_data: { application: "mingzheng", task_id: task.id }, final_answer_mode: "complete",
        }),
      });
      if (remote.headers.get("X-Stream-Status") === "conflict" || remote.status === 409) {
        task.state = "conflict";
        throw new AppError(409, "NEXENT_BUSY", "Nexent 上一轮仍在结束，请稍后继续。");
      }
      if (!remote.ok || !remote.body || !remote.headers.get("Content-Type")?.includes("text/event-stream")) {
        throw new AppError(502, "NEXENT_HTTP", "Nexent 未返回对话流（HTTP " + remote.status + "）。");
      }
      const headerId = Number(remote.headers.get("conversation_id"));
      if (Number.isSafeInteger(headerId) && headerId > 0) task.conversationId = headerId;
      this.update(task);
      for await (const event of events(remote.body)) {
        if (event.type === "conversation_created") {
          const content = event.content as { conversation_id?: number } | undefined;
          const id = event.conversation_id ?? content?.conversation_id ?? Number(event.content);
          if (Number.isSafeInteger(id) && id > 0) task.conversationId = id;
          this.update(task);
        }
        if (event.type === "final_answer" && typeof event.content === "string") answer = event.content;
        if (event.type === "human_interaction") task.events.push({ type: event.type });
        const tool = event.tool_name ?? event.name;
        if (tool && toolNames.has(tool)) task.events.push({ type: event.type, tool });
      }
      if (!answer) throw new AppError(502, "NEXENT_INCOMPLETE", "Nexent 本轮未返回完整答复。");
      this.update(task);
      if (!task.events.some(event => event.type === "mcp_call" || event.type === "human_interaction")) {
        throw new AppError(502, "NEXENT_UNGROUNDED", "本轮尚未取得可核验的披露证据，请从底稿或证据页继续查证。");
      }
      task.state = "complete";
      task.answer = answer;
      return this.publicTask(this.update(task));
    } catch (error) {
      if (abort.signal.aborted) {
        task.state = "cancelled";
        return this.publicTask(task);
      }
      if (deadline.aborted && task.conversationId) {
        await this.requestStop(task.conversationId).catch(() => undefined);
      }
      if (task.state === "running") task.state = "interrupted";
      task.error = error instanceof AppError ? error.message : "Nexent 连接中断，请检查服务后继续。";
      throw new AppError(error instanceof AppError ? error.status : 502, error instanceof AppError ? error.code : "NEXENT_CONNECTION", task.error);
    } finally {
      this.pending.delete(task.id);
      task.runContextId = undefined;
      this.update(task);
    }
  }

  private update(task: AgentTask) {
    const stored = this.storage.task(task.id);
    if (stored && stored.turnId === task.turnId) {
      task.reviewId ??= stored.reviewId;
      const calls = stored.events.filter(event => event.type === "mcp_call");
      task.events = [...calls, ...task.events.filter(event => event.type !== "mcp_call")].slice(-100);
    }
    return this.storage.writeTask(task);
  }

  publicTask(task: AgentTask) {
    const reviewId = task.reviewId ?? this.storage.task(task.id)?.reviewId;
    const { id, asOf, at, caseId, state, turns, conversationId, answer, events, error } = task;
    return { taskId: id, caseId, asOf, at, state, turns, conversationId, answer, events, reviewId, error };
  }

  async cancel(id: string) {
    const task = this.storage.task(id);
    if (!task) throw new AppError(404, "TASK_NOT_FOUND", "找不到该会话。");
    if (task.state !== "running") return this.publicTask(task);
    if (!task.conversationId) {
      this.pending.get(id)?.abort();
      return this.publicTask(this.storage.writeTask({ ...task, state: "cancelled", runContextId: undefined }));
    }
    const remote = await this.requestStop(task.conversationId);
    if (!remote.ok) throw new AppError(502, "NEXENT_STOP_FAILED", "Nexent 未接收停止请求。");
    this.pending.get(id)?.abort();
    return { ...this.publicTask(task), state: "cancelled" };
  }

  private requestStop(conversationId: number) {
    return fetch(this.base + "/chat/stop/" + conversationId, {
      signal: AbortSignal.timeout(10_000), headers: { Authorization: "Bearer " + this.key },
    });
  }
}
