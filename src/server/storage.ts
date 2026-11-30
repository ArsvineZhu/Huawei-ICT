import type { ApplicationApi } from "@themelios/application";
import { appError, errorCode, type ArtifactRef, type Json, type Selection } from "@themelios/core";
import { resolveCut, type Database } from "@themelios/storage";
import { createHash, timingSafeEqual } from "node:crypto";
import type { CaseQuery } from "../contracts";
import type { FinanceReview } from "../finance";

export class AppError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export function digest(value: string | Uint8Array) {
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
  events: { type: string; tool?: string; source?: { id: string; title: string; page: number } }[];
  reviewId?: string;
  error?: string;
};

export const financeSchemaSql = `
  CREATE TABLE ict_saved_result (
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL, as_of TEXT NOT NULL,
    ref TEXT NOT NULL REFERENCES artifacts(ref)
  ) STRICT;
  CREATE INDEX ict_saved_result_case ON ict_saved_result(case_id, as_of);
  CREATE TABLE ict_agent_task (id TEXT PRIMARY KEY, context_id TEXT UNIQUE, payload TEXT NOT NULL) STRICT;
  CREATE TABLE ict_reviewer_session (secret_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL) STRICT;
`;

export type FinanceBasis = FinanceReview & {
  basis: string;
  snapshotId: string;
  at: NonNullable<CaseQuery["at"]>;
};

export type SavedFinanceReview = FinanceReview & Partial<Pick<FinanceBasis, "at" | "snapshotId">> & {
  basis: string;
  id: string;
  resultRef: ArtifactRef;
  sources: readonly Selection[];
  supersedesResultId: string | null;
};

type ResultRow = { ref: ArtifactRef };
const duplicateResult = "ict.result_already_saved";

export class Storage {
  constructor(private readonly database: Database, private readonly resultsApi: ApplicationApi["results"]) {
    for (const { payload } of this.database.read(({ sql }) => sql.query<{ payload: string }>("SELECT payload FROM ict_agent_task").all())) {
      const task = JSON.parse(payload) as AgentTask;
      if (task.state === "running") this.writeTask({ ...task, state: "interrupted", runContextId: undefined });
    }
  }

  async saveResult(result: FinanceBasis, sources: Selection[], supersedesResultId?: string) {
    const identity = JSON.stringify({ basis: result.basis, supersedesResultId: supersedesResultId ?? null });
    const id = "result-" + digest(identity).slice(0, 20);
    const previous = await this.result(id);
    if (previous) return previous;
    const payload = { ...result, id, supersedesResultId: supersedesResultId ?? null };
    try {
      return await this.resultsApi.adopt({
        value: JSON.parse(JSON.stringify(payload)) as Json,
        producer: { kind: "application", name: "ict.finance.review" },
        inputs: sources.map(source => ({ source, delivered: [source], role: "primary" as const })),
        files: [],
      }, (tx, receipt) => {
        if (tx.sql.query("SELECT 1 FROM ict_saved_result WHERE id = ?").get(id)) throw appError(duplicateResult);
        tx.sql.run("INSERT INTO ict_saved_result VALUES (?, ?, ?, ?)", id, payload.caseId, payload.asOf, receipt.ref);
        return { ...payload, resultRef: receipt.ref, sources };
      });
    } catch (error) {
      if (errorCode(error) === duplicateResult) {
        const saved = await this.result(id);
        if (saved) return saved;
      }
      throw error;
    }
  }

  private async readResult(ref: ArtifactRef): Promise<SavedFinanceReview> {
    const saved = await this.resultsApi.read(ref);
    return {
      ...(saved.value as unknown as Omit<SavedFinanceReview, "resultRef" | "sources">),
      resultRef: saved.ref,
      sources: saved.inputs.map(input => input.source),
    };
  }

  results(caseId: string, scope?: Partial<Pick<CaseQuery, "asOf" | "at">>) {
    const rows = this.database.read(tx => tx.sql.query<ResultRow>(`
      SELECT r.ref FROM ict_saved_result r JOIN artifacts a ON a.ref = r.ref
      WHERE r.case_id = ? AND (? IS NULL OR r.as_of <= ?) AND a.created_seq <= ?
      ORDER BY r.as_of, r.id
    `).all(caseId, scope?.asOf ?? null, scope?.asOf ?? null, resolveCut(tx, scope?.at)));
    return Promise.all(rows.map(row => this.readResult(row.ref)));
  }

  async result(id: string) {
    const row = this.database.read(({ sql }) => sql.query<ResultRow>("SELECT ref FROM ict_saved_result WHERE id = ?").get(id));
    return row ? this.readResult(row.ref) : null;
  }

  task(id: string, byContext = false): AgentTask | undefined {
    const row = this.database.read(({ sql }) => sql.query<{ payload: string }>(byContext
      ? "SELECT payload FROM ict_agent_task WHERE context_id = ?"
      : "SELECT payload FROM ict_agent_task WHERE id = ?").get(id));
    return row ? JSON.parse(row.payload) as AgentTask : undefined;
  }

  writeTask(task: AgentTask) {
    this.database.write(({ sql }) => {
      sql.run(`INSERT INTO ict_agent_task VALUES (?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET context_id=excluded.context_id, payload=excluded.payload`,
      task.id, task.runContextId ?? null, JSON.stringify(task));
    });
    return task;
  }

  openSession() {
    const secret = crypto.randomUUID() + crypto.randomUUID();
    const expiresAt = Date.now() + 8 * 60 * 60 * 1000;
    this.database.write(({ sql }) => {
      sql.run("DELETE FROM ict_reviewer_session WHERE expires_at <= ?", Date.now());
      sql.run("INSERT INTO ict_reviewer_session VALUES (?, ?)", digest(secret), expiresAt);
    });
    return { secret, expiresAt };
  }

  isSession(secret: string) {
    return Boolean(secret && this.database.read(({ sql }) => sql.query(
      "SELECT 1 FROM ict_reviewer_session WHERE secret_hash = ? AND expires_at > ?",
    ).get(digest(secret), Date.now())));
  }

  closeSession(secret: string) {
    this.database.write(({ sql }) => { sql.run("DELETE FROM ict_reviewer_session WHERE secret_hash = ?", digest(secret)); });
  }
}
