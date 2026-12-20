package com.dataagent.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import jakarta.persistence.Version;

import java.time.Instant;
import java.util.UUID;

/**
 * A staged evolution to a governed knowledge asset. Proposals never mutate the
 * target directly: a preflight must pass and an explicit human decision applies
 * the selected hunks with content preconditions.
 */
@Entity
@Table(name = "evolution_proposal")
public class EvolutionProposal extends BaseEntity {

    @Column(name = "tenant_id", nullable = false, length = 80)
    private String tenantId = "default";
    @Column(nullable = false, length = 40)
    private String kind;
    @Column(name = "target_type", nullable = false, length = 40)
    private String targetType = "VERIFIED_QUERY";
    @Column(name = "target_id", nullable = false)
    private UUID targetId;
    @Column(nullable = false, length = 320)
    private String title;
    @Column(columnDefinition = "TEXT")
    private String rationale;
    @Column(nullable = false, length = 64)
    private String fingerprint;
    @Column(name = "patches_json", nullable = false, columnDefinition = "TEXT")
    private String patchesJson;
    @Column(name = "evidence_json", columnDefinition = "TEXT")
    private String evidenceJson;
    @Column(nullable = false, length = 20)
    private String status = "PENDING";
    @Column(name = "validation_status", nullable = false, length = 20)
    private String validationStatus = "NOT_VALIDATED";
    @Column(name = "validation_message", length = 2000)
    private String validationMessage;
    @Column(name = "validated_at")
    private Instant validatedAt;
    @Column(name = "validated_sql_hash", length = 64)
    private String validatedSqlHash;
    /** Hash of the complete target snapshot observed at preflight time. */
    @Column(name = "validated_target_hash", length = 64)
    private String validatedTargetHash;
    /** Canonical target snapshot at preflight time; lets the UI explain what changed. */
    @Column(name = "validated_target_state", columnDefinition = "TEXT")
    private String validatedTargetState;
    /** For usage signals: reuse count when the reviewer rejected or rolled back the proposal. */
    @Column(name = "decision_use_count")
    private Integer decisionUseCount;
    @Column(nullable = false)
    private int occurrences = 1;
    @Column(name = "last_seen_at")
    private Instant lastSeenAt;
    @Column(name = "decided_by", length = 120)
    private String decidedBy;
    @Column(name = "decided_at")
    private Instant decidedAt;
    @Column(name = "resolution_note", length = 2000)
    private String resolutionNote;
    /** Rollback is an overlay on the original decision; it never overwrites decidedBy/decidedAt or its note. */
    @Column(name = "rolled_back_by", length = 120)
    private String rolledBackBy;
    @Column(name = "rolled_back_at")
    private Instant rolledBackAt;
    @Column(name = "rollback_note", length = 2000)
    private String rollbackNote;
    @Version
    @Column(name = "lock_version", nullable = false)
    private long lockVersion;

    public String getTenantId() { return tenantId; }
    public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getKind() { return kind; }
    public void setKind(String kind) { this.kind = kind; }
    public String getTargetType() { return targetType; }
    public void setTargetType(String targetType) { this.targetType = targetType; }
    public UUID getTargetId() { return targetId; }
    public void setTargetId(UUID targetId) { this.targetId = targetId; }
    public String getTitle() { return title; }
    public void setTitle(String title) { this.title = title; }
    public String getRationale() { return rationale; }
    public void setRationale(String rationale) { this.rationale = rationale; }
    public String getFingerprint() { return fingerprint; }
    public void setFingerprint(String fingerprint) { this.fingerprint = fingerprint; }
    public String getPatchesJson() { return patchesJson; }
    public void setPatchesJson(String patchesJson) { this.patchesJson = patchesJson; }
    public String getEvidenceJson() { return evidenceJson; }
    public void setEvidenceJson(String evidenceJson) { this.evidenceJson = evidenceJson; }
    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }
    public String getValidationStatus() { return validationStatus; }
    public void setValidationStatus(String validationStatus) { this.validationStatus = validationStatus; }
    public String getValidationMessage() { return validationMessage; }
    public void setValidationMessage(String validationMessage) { this.validationMessage = validationMessage; }
    public Instant getValidatedAt() { return validatedAt; }
    public void setValidatedAt(Instant validatedAt) { this.validatedAt = validatedAt; }
    public String getValidatedSqlHash() { return validatedSqlHash; }
    public void setValidatedSqlHash(String validatedSqlHash) { this.validatedSqlHash = validatedSqlHash; }
    public String getValidatedTargetHash() { return validatedTargetHash; }
    public void setValidatedTargetHash(String validatedTargetHash) { this.validatedTargetHash = validatedTargetHash; }
    public String getValidatedTargetState() { return validatedTargetState; }
    public void setValidatedTargetState(String validatedTargetState) { this.validatedTargetState = validatedTargetState; }
    public Integer getDecisionUseCount() { return decisionUseCount; }
    public void setDecisionUseCount(Integer decisionUseCount) { this.decisionUseCount = decisionUseCount; }
    public int getOccurrences() { return occurrences; }
    public void setOccurrences(int occurrences) { this.occurrences = occurrences; }
    public Instant getLastSeenAt() { return lastSeenAt; }
    public void setLastSeenAt(Instant lastSeenAt) { this.lastSeenAt = lastSeenAt; }
    public String getDecidedBy() { return decidedBy; }
    public void setDecidedBy(String decidedBy) { this.decidedBy = decidedBy; }
    public Instant getDecidedAt() { return decidedAt; }
    public void setDecidedAt(Instant decidedAt) { this.decidedAt = decidedAt; }
    public String getResolutionNote() { return resolutionNote; }
    public void setResolutionNote(String resolutionNote) { this.resolutionNote = resolutionNote; }
    public String getRolledBackBy() { return rolledBackBy; }
    public void setRolledBackBy(String rolledBackBy) { this.rolledBackBy = rolledBackBy; }
    public Instant getRolledBackAt() { return rolledBackAt; }
    public void setRolledBackAt(Instant rolledBackAt) { this.rolledBackAt = rolledBackAt; }
    public String getRollbackNote() { return rollbackNote; }
    public void setRollbackNote(String rollbackNote) { this.rollbackNote = rollbackNote; }
    public long getLockVersion() { return lockVersion; }
    public void setLockVersion(long lockVersion) { this.lockVersion = lockVersion; }
}
