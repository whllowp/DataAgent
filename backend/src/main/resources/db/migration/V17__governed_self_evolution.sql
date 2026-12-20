-- Governed self-evolution: feedback and usage signals become staged,
-- reviewable proposals. Applying a proposal is content-checked and every
-- apply/rollback is recorded as an append-only revision.

CREATE TABLE evolution_proposal (
    id UUID PRIMARY KEY,
    tenant_id VARCHAR(80) NOT NULL DEFAULT 'default',
    kind VARCHAR(40) NOT NULL,
    target_type VARCHAR(40) NOT NULL,
    target_id UUID NOT NULL,
    title VARCHAR(320) NOT NULL,
    rationale TEXT,
    fingerprint VARCHAR(64) NOT NULL,
    patches_json TEXT NOT NULL,
    evidence_json TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    validation_status VARCHAR(20) NOT NULL DEFAULT 'NOT_VALIDATED',
    validation_message VARCHAR(2000),
    validated_at TIMESTAMP,
    validated_sql_hash VARCHAR(64),
    occurrences INT NOT NULL DEFAULT 1,
    last_seen_at TIMESTAMP,
    decided_by VARCHAR(120),
    decided_at TIMESTAMP,
    resolution_note VARCHAR(2000),
    lock_version BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL,
    updated_at TIMESTAMP NOT NULL
);

CREATE INDEX idx_evolution_proposal_tenant ON evolution_proposal (tenant_id, created_at);
CREATE INDEX idx_evolution_proposal_target ON evolution_proposal (tenant_id, target_id, status);
CREATE INDEX idx_evolution_proposal_fingerprint ON evolution_proposal (tenant_id, fingerprint, status);

CREATE TABLE evolution_revision (
    id UUID PRIMARY KEY,
    tenant_id VARCHAR(80) NOT NULL DEFAULT 'default',
    proposal_id UUID NOT NULL,
    revision_number INT NOT NULL,
    action VARCHAR(20) NOT NULL,
    actor VARCHAR(120) NOT NULL,
    summary VARCHAR(1000) NOT NULL,
    patches_json TEXT NOT NULL,
    before_state TEXT NOT NULL,
    after_state TEXT NOT NULL,
    created_at TIMESTAMP NOT NULL,
    updated_at TIMESTAMP NOT NULL
);

CREATE UNIQUE INDEX uk_evolution_revision ON evolution_revision (proposal_id, revision_number);
CREATE INDEX idx_evolution_revision_tenant ON evolution_revision (tenant_id, created_at);
