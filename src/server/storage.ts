import { Database } from "bun:sqlite";
import { createHash, timingSafeEqual } from "node:crypto";
import type { CaseQuery } from "../contracts";

export class AppError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function sameSecret(actual: string, expected: string) {
  return timingSafeEqual(Buffer.from(digest(actual)), Buffer.from(digest(expected)));
}

export type AgentTask = CaseQuery & {
  id: string;
  state: "running" | "complete" | "interrupted" | "cancelled" | "conflict";
  turns: number;
  conversationId?: number;
  runContextId?: string;
  turnId?: string;
  answer?: string;
  events: { type: string; tool?: string }[];
  reviewId?: string;
  error?: string;
};

export class Storage {
  readonly db: Database;

  constructor(path: string) {
    this.db = new Database(path, { create: true });
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS saved_result (id TEXT PRIMARY KEY, case_id TEXT NOT NULL, as_of TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS saved_result_case ON saved_result(case_id, as_of);
      CREATE TABLE IF NOT EXISTS agent_task (id TEXT PRIMARY KEY, context_id TEXT UNIQUE, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reviewer_session (secret_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
    `);
    for (const { payload } of this.db.query("SELECT payload FROM agent_task").all() as { payload: string }[]) {
      const task = JSON.parse(payload) as AgentTask;
      if (task.state === "running") this.writeTask({ ...task, state: "interrupted", runContextId: undefined });
    }
  }

  saveResult<T extends CaseQuery>(result: T, supersedesResultId?: string) {
    const identity = JSON.stringify({ result, supersedesResultId: supersedesResultId ?? null });
    const id = "result-" + digest(identity).slice(0, 20);
    const payload = { ...result, id, supersedesResultId: supersedesResultId ?? null };
    this.db.query("INSERT OR IGNORE INTO saved_result VALUES (?, ?, ?, ?)").run(id, result.caseId, result.asOf, JSON.stringify(payload));
    return payload;
  }

  results(caseId: string) {
    return this.db.query("SELECT payload FROM saved_result WHERE case_id = ? ORDER BY as_of, id").all(caseId)
      .map(row => JSON.parse((row as { payload: string }).payload));
  }

  result(id: string) {
    const row = this.db.query("SELECT payload FROM saved_result WHERE id = ?").get(id) as { payload: string } | null;
    return row && JSON.parse(row.payload);
  }

  task(id: string, byContext = false): AgentTask | undefined {
    const row = (byContext ? this.db.query("SELECT payload FROM agent_task WHERE context_id = ?")
      : this.db.query("SELECT payload FROM agent_task WHERE id = ?")).get(id) as { payload: string } | null;
    return row ? JSON.parse(row.payload) as AgentTask : undefined;
  }

  writeTask(task: AgentTask) {
    this.db.query(`INSERT INTO agent_task VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET context_id=excluded.context_id, payload=excluded.payload`)
      .run(task.id, task.runContextId ?? null, JSON.stringify(task));
    return task;
  }

  openSession() {
    const secret = crypto.randomUUID() + crypto.randomUUID();
    const expiresAt = Date.now() + 8 * 60 * 60 * 1000;
    this.db.query("DELETE FROM reviewer_session WHERE expires_at <= ?").run(Date.now());
    this.db.query("INSERT INTO reviewer_session VALUES (?, ?)").run(digest(secret), expiresAt);
    return { secret, expiresAt };
  }

  isSession(secret: string) {
    return Boolean(secret && this.db.query("SELECT 1 FROM reviewer_session WHERE secret_hash = ? AND expires_at > ?")
      .get(digest(secret), Date.now()));
  }

  closeSession(secret: string) {
    this.db.query("DELETE FROM reviewer_session WHERE secret_hash = ?").run(digest(secret));
  }
}
