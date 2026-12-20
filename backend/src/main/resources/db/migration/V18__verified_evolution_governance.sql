-- Governance hardening for the self-evolution loop.
-- 1. Validation is bound to an immutable snapshot of the whole target, not only SQL.
-- 2. A revoked usage proposal must cool down and collect fresh reuses.
-- 3. Rollback keeps the original human decision intact and records its own actor/note.
ALTER TABLE evolution_proposal ADD COLUMN validated_target_hash VARCHAR(64);
ALTER TABLE evolution_proposal ADD COLUMN validated_target_state TEXT;
ALTER TABLE evolution_proposal ADD COLUMN decision_use_count INT;
ALTER TABLE evolution_proposal ADD COLUMN rolled_back_by VARCHAR(120);
ALTER TABLE evolution_proposal ADD COLUMN rolled_back_at TIMESTAMP;
ALTER TABLE evolution_proposal ADD COLUMN rollback_note VARCHAR(2000);

CREATE INDEX idx_evolution_proposal_tenant_kind
    ON evolution_proposal (tenant_id, kind, target_id, status, decided_at);

-- 4. Idempotent feedback intake: an identical replay returns the original signal
--    instead of minting duplicate draft queries, proposals and memories.
ALTER TABLE agent_feedback ADD COLUMN submission_key VARCHAR(64);
ALTER TABLE agent_feedback ADD COLUMN replay_count INT NOT NULL DEFAULT 1;
ALTER TABLE agent_feedback ADD COLUMN evolution_proposal_id UUID;
ALTER TABLE agent_feedback ADD COLUMN domain VARCHAR(120);
CREATE UNIQUE INDEX uk_feedback_submission_key ON agent_feedback (submission_key);
