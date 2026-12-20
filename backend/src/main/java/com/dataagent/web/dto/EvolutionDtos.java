package com.dataagent.web.dto;

import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public final class EvolutionDtos {

    private EvolutionDtos() {
    }

    /** One field-level change. {@code before} is the content precondition. */
    public record Hunk(String id, String field, String before, String after, String reason) {
    }

    public record AcceptRequest(
            List<String> hunkIds,
            @Size(max = 1000) String note,
            /** Optional optimistic concurrency token from ProposalView.lockVersion. */
            Long expectedLockVersion
    ) {
        public AcceptRequest(List<String> hunkIds, String note) {
            this(hunkIds, note, null);
        }
    }

    public record DecisionRequest(
            @Size(max = 1000) String note,
            /** Optional optimistic concurrency token from ProposalView.lockVersion. */
            Long expectedLockVersion
    ) {
        public DecisionRequest(String note) {
            this(note, null);
        }
    }

    /**
     * Server-computed freshness of a stored preflight. {@code state} is one of
     * NOT_VALIDATED, FAILED, CURRENT, STALE or TARGET_MISSING.
     */
    public record ValidationFreshness(
            String state,
            boolean current,
            List<String> changedFields,
            String message
    ) {
    }

    /** Current target asset as seen by the reviewer; never trusted from the client. */
    public record TargetContext(
            UUID id,
            String question,
            String sqlText,
            UUID datasourceId,
            String status,
            String notes,
            String owner,
            String tags,
            int useCount,
            Instant updatedAt
    ) {
    }

    public record RevisionView(
            UUID id,
            UUID proposalId,
            int revisionNumber,
            String action,
            String actor,
            String summary,
            List<Hunk> hunks,
            String beforeState,
            String afterState,
            Instant createdAt
    ) {
    }

    /** One immutable row of the read-only preflight ledger. */
    public record ValidationAttemptView(
            UUID id,
            UUID proposalId,
            int attemptNumber,
            String outcome,
            String actor,
            String message,
            String sqlText,
            String sqlHash,
            String targetHash,
            List<String> changedFields,
            Integer rowCount,
            Long elapsedMs,
            Instant createdAt
    ) {
    }

    public record ProposalView(
            UUID id,
            String kind,
            String targetType,
            UUID targetId,
            String title,
            String rationale,
            String status,
            String validationStatus,
            String validationMessage,
            Instant validatedAt,
            int occurrences,
            Instant lastSeenAt,
            String decidedBy,
            Instant decidedAt,
            String resolutionNote,
            List<Hunk> hunks,
            Map<String, Object> evidence,
            List<RevisionView> revisions,
            List<ValidationAttemptView> validationAttempts,
            Instant createdAt,
            Instant updatedAt,
            ValidationFreshness validationFreshness,
            TargetContext target,
            String rolledBackBy,
            Instant rolledBackAt,
            String rollbackNote,
            long lockVersion
    ) {
    }

    public record ProposalPage(
            List<ProposalView> items,
            int page,
            int size,
            long totalElements,
            int totalPages,
            boolean first,
            boolean last
    ) {
    }

    public record Overview(
            int total,
            int pending,
            int accepted,
            int partiallyAccepted,
            int rejected,
            int rolledBack,
            int validatedPassed,
            int validatedFailed,
            int awaitingValidation,
            int staleValidations,
            Map<String, Integer> byKind,
            Instant generatedAt
    ) {
    }

    /**
     * Tenant-scoped governance analytics. Rates and response times are derived
     * from persisted proposals only; they never execute SQL or change state.
     * acceptanceRate = (accepted + partiallyAccepted) / (accepted + partiallyAccepted + rejected).
     * rollbackRate = rolledBack / (accepted + partiallyAccepted + rolledBack).
     * trend covers the last 14 UTC days and counts decisions on the day they happened.
     */
    public record Metrics(
            int total,
            int pending,
            int accepted,
            int partiallyAccepted,
            int rejected,
            int rolledBack,
            double acceptanceRate,
            double rollbackRate,
            Double avgTimeToDecisionSeconds,
            Double avgTimeToRollbackSeconds,
            int pendingOver24h,
            Long oldestPendingAgeSeconds,
            int freshValidated,
            int staleValidated,
            int failedValidated,
            int awaitingValidation,
            Map<String, Integer> byKind,
            List<DayBucket> trend,
            List<ActorThroughput> byActor,
            Instant generatedAt
    ) {
    }

    public record DayBucket(String date, int created, int approved, int rejected, int rolledBack) {
    }

    public record ActorThroughput(String actor, int approved, int rejected, int rolledBack) {
    }
}
