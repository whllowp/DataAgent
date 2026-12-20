package com.dataagent.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;

import java.time.Instant;
import java.util.UUID;

/**
 * Immutable record of one read-only preflight execution for an evolution
 * proposal. The proposal stores only the latest verdict; this ledger keeps
 * failed and superseded runs as review evidence.
 */
@Entity
@Table(name = "evolution_validation_attempt")
public class EvolutionValidationAttempt extends BaseEntity {

    @Column(name = "tenant_id", nullable = false, length = 80)
    private String tenantId = "default";
    @Column(name = "proposal_id", nullable = false)
    private UUID proposalId;
    @Column(name = "attempt_number", nullable = false)
    private int attemptNumber;
    @Column(nullable = false, length = 20)
    private String outcome;
    @Column(nullable = false, length = 120)
    private String actor;
    @Column(length = 2000)
    private String message;
    @Column(name = "sql_text", columnDefinition = "TEXT")
    private String sqlText;
    @Column(name = "sql_hash", length = 64)
    private String sqlHash;
    @Column(name = "target_hash", length = 64)
    private String targetHash;
    @Column(name = "changed_fields", length = 1000)
    private String changedFields;
    @Column(name = "row_count")
    private Integer rowCount;
    @Column(name = "elapsed_ms")
    private Long elapsedMs;

    public String getTenantId() { return tenantId; }
    public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public UUID getProposalId() { return proposalId; }
    public void setProposalId(UUID proposalId) { this.proposalId = proposalId; }
    public int getAttemptNumber() { return attemptNumber; }
    public void setAttemptNumber(int attemptNumber) { this.attemptNumber = attemptNumber; }
    public String getOutcome() { return outcome; }
    public void setOutcome(String outcome) { this.outcome = outcome; }
    public String getActor() { return actor; }
    public void setActor(String actor) { this.actor = actor; }
    public String getMessage() { return message; }
    public void setMessage(String message) { this.message = message; }
    public String getSqlText() { return sqlText; }
    public void setSqlText(String sqlText) { this.sqlText = sqlText; }
    public String getSqlHash() { return sqlHash; }
    public void setSqlHash(String sqlHash) { this.sqlHash = sqlHash; }
    public String getTargetHash() { return targetHash; }
    public void setTargetHash(String targetHash) { this.targetHash = targetHash; }
    public String getChangedFields() { return changedFields; }
    public void setChangedFields(String changedFields) { this.changedFields = changedFields; }
    public Integer getRowCount() { return rowCount; }
    public void setRowCount(Integer rowCount) { this.rowCount = rowCount; }
    public Long getElapsedMs() { return elapsedMs; }
    public void setElapsedMs(Long elapsedMs) { this.elapsedMs = elapsedMs; }
    /** BaseEntity has no setter hook for a back-dated audit timestamp; this keeps it aligned with validatedAt. */
    public void alignCreatedAt(Instant at) {
        if (at != null) {
            setCreatedAt(at);
        }
    }
}
