-- Append-only evidence for every read-only preflight attempt. The proposal row
-- holds only the latest verdict; this table preserves the full run history
-- (including failures) so reviewers can see whether a green result is stable.

CREATE TABLE evolution_validation_attempt (
    id UUID PRIMARY KEY,
    tenant_id VARCHAR(80) NOT NULL DEFAULT 'default',
    proposal_id UUID NOT NULL,
    attempt_number INT NOT NULL,
    outcome VARCHAR(20) NOT NULL,
    actor VARCHAR(120) NOT NULL,
    message VARCHAR(2000),
    sql_text TEXT,
    sql_hash VARCHAR(64),
    target_hash VARCHAR(64),
    changed_fields VARCHAR(1000),
    row_count INT,
    elapsed_ms BIGINT,
    created_at TIMESTAMP NOT NULL,
    updated_at TIMESTAMP NOT NULL
);

CREATE UNIQUE INDEX uk_evo_validation_attempt ON evolution_validation_attempt (proposal_id, attempt_number);
CREATE INDEX idx_evo_validation_attempt_tenant ON evolution_validation_attempt (tenant_id, created_at);
