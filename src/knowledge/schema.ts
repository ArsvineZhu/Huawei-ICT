export const schema = `
CREATE TABLE IF NOT EXISTS k_case (
  id TEXT PRIMARY KEY,
  body TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS k_document (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES k_case(id),
  published_at TEXT NOT NULL,
  supersedes TEXT REFERENCES k_document(id) DEFERRABLE INITIALLY DEFERRED,
  supplements TEXT REFERENCES k_document(id) DEFERRABLE INITIALLY DEFERRED,
  body TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS k_document_cut ON k_document(case_id, published_at, id);

CREATE TABLE IF NOT EXISTS k_evidence (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES k_document(id),
  page INTEGER NOT NULL CHECK (page >= 1),
  body TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS k_evidence_document ON k_evidence(document_id, page, id);

CREATE VIRTUAL TABLE IF NOT EXISTS k_evidence_fts USING fts5(
  evidence_id UNINDEXED,
  label_tokens,
  body_tokens,
  tokenize = 'unicode61'
);

CREATE TABLE IF NOT EXISTS k_observation (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES k_case(id),
  effective_at TEXT NOT NULL,
  supersedes TEXT REFERENCES k_observation(id) DEFERRABLE INITIALLY DEFERRED,
  body TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS k_observation_cut ON k_observation(case_id, effective_at, id);

CREATE TABLE IF NOT EXISTS k_observation_evidence (
  observation_id TEXT NOT NULL REFERENCES k_observation(id),
  evidence_id TEXT NOT NULL REFERENCES k_evidence(id),
  PRIMARY KEY (observation_id, evidence_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS k_observation_evidence_reverse ON k_observation_evidence(evidence_id, observation_id);

CREATE TABLE IF NOT EXISTS k_candidate (
  id TEXT PRIMARY KEY,
  observation_id TEXT NOT NULL,
  case_id TEXT NOT NULL REFERENCES k_case(id),
  value_evidence_id TEXT REFERENCES k_evidence(id),
  submitted_at TEXT NOT NULL,
  body TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS k_candidate_case ON k_candidate(case_id, submitted_at, id);
CREATE INDEX IF NOT EXISTS k_candidate_observation ON k_candidate(observation_id);

CREATE TABLE IF NOT EXISTS k_candidate_decision (
  candidate_id TEXT PRIMARY KEY REFERENCES k_candidate(id),
  reviewed_at TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('accept', 'reject', 'request-evidence')),
  reviewer TEXT NOT NULL,
  reason TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS k_proposal (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES k_case(id),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS k_proposal_case ON k_proposal(case_id, created_at, id);

CREATE TABLE IF NOT EXISTS k_proposal_revision (
  proposal_id TEXT NOT NULL REFERENCES k_proposal(id),
  revision INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (proposal_id, revision)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS k_assessment (
  id TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  evaluated_at TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  body TEXT NOT NULL,
  UNIQUE (proposal_id, revision, fingerprint),
  FOREIGN KEY (proposal_id, revision) REFERENCES k_proposal_revision(proposal_id, revision)
) STRICT;

CREATE TABLE IF NOT EXISTS k_decision (
  proposal_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  assessment_id TEXT REFERENCES k_assessment(id),
  reviewed_at TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('accept', 'reject', 'request-evidence')),
  reviewer TEXT NOT NULL,
  reason TEXT NOT NULL,
  PRIMARY KEY (proposal_id, revision),
  FOREIGN KEY (proposal_id, revision) REFERENCES k_proposal_revision(proposal_id, revision)
) STRICT, WITHOUT ROWID;
`;
