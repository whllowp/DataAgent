package com.dataagent.service;

import com.dataagent.domain.EvolutionProposal;
import com.dataagent.domain.EvolutionRevision;
import com.dataagent.domain.EvolutionValidationAttempt;
import com.dataagent.domain.VerifiedQuery;
import com.dataagent.repository.EvolutionProposalRepository;
import com.dataagent.repository.EvolutionRevisionRepository;
import com.dataagent.repository.EvolutionValidationAttemptRepository;
import com.dataagent.repository.VerifiedQueryRepository;
import com.dataagent.security.AuthContext;
import com.dataagent.web.ApiException;
import com.dataagent.web.dto.EvolutionDtos;
import com.dataagent.web.dto.SqlDtos;
import com.dataagent.web.dto.VerifiedQueryDtos;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Governed self-evolution loop inspired by QwenPaw-Data's staged skill patches
 * and Auto-Ontology's certified-correction / usage feedback.
 *
 * <pre>
 * signal (user correction / successful reuse) -> staged proposal (PENDING)
 *   -> read-only preflight bound to a target snapshot -> explicit human decision
 *   -> content-checked apply -> append-only revision -> optional rollback
 * </pre>
 *
 * The loop only proposes; it never silently promotes an unvalidated asset.
 * Actors are derived from the authenticated principal and never trusted from
 * request bodies. A rejected or rolled-back usage proposal must collect a full
 * threshold of fresh reuses before it can be staged again.
 */
@Service
public class SelfEvolutionService {

    public static final String CORRECTION_CERTIFY = "CORRECTION_CERTIFY";
    public static final String USAGE_PROMOTION = "USAGE_PROMOTION";
    public static final String TARGET_VERIFIED_QUERY = "VERIFIED_QUERY";

    private static final Logger log = LoggerFactory.getLogger(SelfEvolutionService.class);
    private static final Set<String> MUTABLE_FIELDS = Set.of("status", "notes");
    private static final Set<String> PROPOSAL_STATUSES = Set.of(
            "PENDING", "ACCEPTED", "PARTIAL", "REJECTED", "ROLLED_BACK");
    private static final Set<String> PROPOSAL_KINDS = Set.of(CORRECTION_CERTIFY, USAGE_PROMOTION);
    private static final int DEFAULT_PAGE_SIZE = 20;
    private static final int MAX_PAGE_SIZE = 100;
    private static final int MAX_SEARCH_LENGTH = 200;

    private final EvolutionProposalRepository proposals;
    private final EvolutionRevisionRepository revisions;
    private final EvolutionValidationAttemptRepository validationAttempts;
    private final VerifiedQueryRepository verifiedQueries;
    private final JdbcQueryService jdbcQueries;
    private final DatasourceService datasources;
    private final AuditService audit;
    private final ObjectMapper objectMapper;
    private final int usagePromotionThreshold;

    public SelfEvolutionService(EvolutionProposalRepository proposals,
                                EvolutionRevisionRepository revisions,
                                EvolutionValidationAttemptRepository validationAttempts,
                                VerifiedQueryRepository verifiedQueries,
                                JdbcQueryService jdbcQueries,
                                DatasourceService datasources,
                                AuditService audit,
                                ObjectMapper objectMapper,
                                @Value("${dataagent.evolution.usage-promotion-threshold:3}") int usagePromotionThreshold) {
        this.proposals = proposals;
        this.revisions = revisions;
        this.validationAttempts = validationAttempts;
        this.verifiedQueries = verifiedQueries;
        this.jdbcQueries = jdbcQueries;
        this.datasources = datasources;
        this.audit = audit;
        this.objectMapper = objectMapper;
        this.usagePromotionThreshold = Math.max(1, usagePromotionThreshold);
    }

    // ------------------------------------------------------------------ signals

    /**
     * Feedback-driven signal. Called inside the feedback transaction after the
     * corrected draft already exists, so the proposal stages a promotion and
     * provenance note instead of rewriting the user's asset behind their back.
     */
    @Transactional
    public EvolutionDtos.ProposalView suggestFromFeedback(
            UUID feedbackId, VerifiedQueryDtos.View target, String correction,
            String notes, String sessionId, Integer rating) {
        List<EvolutionDtos.Hunk> hunks = new ArrayList<>();
        if (!"VERIFIED".equalsIgnoreCase(target.status())) {
            hunks.add(new EvolutionDtos.Hunk("promote-status", "status", target.status(), "VERIFIED",
                    "用户反馈提供了纠正后的 SQL；执行预检并人工批准后，才进入已验证查询上下文。"));
        }
        String addition = "\n[evolution feedback=" + feedbackId + "] 纠正口径: " + safe(correction).strip();
        if (notes != null && !notes.isBlank() && !notes.strip().equals(safe(correction).strip())) {
            addition += "；备注: " + notes.strip();
        }
        String existingNotes = target.notes() == null ? "" : target.notes().stripTrailing();
        String afterNotes = existingNotes + addition;
        if (!afterNotes.equals(existingNotes)) {
            hunks.add(new EvolutionDtos.Hunk("annotate-feedback", "notes", target.notes(), afterNotes,
                    "把用户纠正和反馈来源写回资产，便于审计与后续复用。"));
        }
        if (hunks.isEmpty()) {
            return null;
        }
        Map<String, Object> evidence = new LinkedHashMap<>();
        evidence.put("source", "USER_FEEDBACK");
        evidence.put("feedbackId", feedbackId);
        evidence.put("sessionId", sessionId);
        evidence.put("rating", rating);
        evidence.put("submittedBy", actor());
        evidence.put("correction", correction);
        evidence.put("observedUseCount", target.useCount());
        EvolutionProposal proposal = stage(tenant(), CORRECTION_CERTIFY, target.id(),
                "依据用户纠正晋级已验证查询: " + truncate(safe(target.question()), 160),
                "用户反馈给出了纠正后的查询。系统已生成草稿和可选补丁；必须先通过只读 SQL 预检，"
                        + "再由有权限的审核人批准，才会被标记为 VERIFIED 并进入 Agent 上下文。",
                hunks, evidence);
        return view(proposal);
    }

    /**
     * Usage-driven signal. Only explicit successful reuse events count; the
     * proposal still has to pass the same preflight and human gate as feedback.
     * A rejected or rolled-back promotion enters a cooldown measured in fresh
     * reuses: history can never be replayed to re-nag the reviewer for free.
     */
    @Transactional
    public EvolutionDtos.ProposalView suggestFromUsage(VerifiedQuery target) {
        String tenant = tenant();
        if (target == null || "VERIFIED".equalsIgnoreCase(target.getStatus())
                || target.getUseCount() < usagePromotionThreshold) {
            return null;
        }
        // An accepted/partially accepted promotion is terminal while the asset is
        // non-VERIFIED; explicit rollback is the only path back into the loop.
        if (proposals.existsByTenantIdAndKindAndTargetIdAndStatusIn(tenant, USAGE_PROMOTION, target.getId(),
                List.of("ACCEPTED", "PARTIAL"))) {
            return null;
        }
        Map<String, Object> evidence = new LinkedHashMap<>();
        evidence.put("source", "USAGE_REUSE");
        evidence.put("threshold", usagePromotionThreshold);
        List<EvolutionProposal> revoked = proposals
                .findByTenantIdAndKindAndTargetIdAndStatusInOrderByDecidedAtDesc(
                        tenant, USAGE_PROMOTION, target.getId(), List.of("REJECTED", "ROLLED_BACK"));
        if (!revoked.isEmpty()) {
            EvolutionProposal previous = revoked.get(0);
            if (previous.getDecisionUseCount() == null) {
                // Legacy rows predate cooldown accounting. Start counting from now
                // rather than guessing how many uses happened after the revocation.
                previous.setDecisionUseCount(target.getUseCount());
                proposals.save(previous);
                return null;
            }
            int freshReuses = Math.max(0, target.getUseCount() - previous.getDecisionUseCount());
            if (freshReuses < usagePromotionThreshold) {
                return null;
            }
            evidence.put("freshReuses", freshReuses);
            evidence.put("priorProposalId", previous.getId());
            evidence.put("priorResolution", previous.getStatus());
        }
        evidence.put("useCount", target.getUseCount());
        evidence.put("lastValidationStatus", target.getLastValidationStatus());
        evidence.put("previousStatus", target.getStatus());
        List<EvolutionDtos.Hunk> hunks = List.of(new EvolutionDtos.Hunk(
                "promote-status", "status", target.getStatus(), "VERIFIED",
                "查询已被反复选用（" + target.getUseCount() + " 次，达到阈值 " + usagePromotionThreshold
                        + "）；预检与人工批准后晋级。"));
        EvolutionProposal proposal = stage(tenant, USAGE_PROMOTION, target.getId(),
                "按复用热度晋级已验证查询: " + truncate(safe(target.getQuestion()), 160),
                "该查询持续被选择和复用，达到晋级阈值。热度只是候选信号，不等于正确性认证："
                        + "仍需只读预检通过并由审核人批准。",
                hunks, evidence);
        return view(proposal);
    }

    // ------------------------------------------------------------------ queries

    @Transactional(readOnly = true)
    public List<EvolutionDtos.ProposalView> list(String status) {
        String tenant = tenant();
        String normalized = normalizeStatus(status);
        List<EvolutionProposal> rows = normalized == null
                ? proposals.findByTenantIdOrderByCreatedAtDesc(tenant)
                : proposals.findByTenantIdAndStatusOrderByCreatedAtDesc(tenant, normalized);
        return views(rows);
    }

    /** Server-side filtered, paginated review queue. Newest first, bounded page size. */
    @Transactional(readOnly = true)
    public EvolutionDtos.ProposalPage page(String status, String kind, String query, Integer page, Integer size) {
        String normalizedStatus = normalizeStatus(status);
        String normalizedKind = null;
        if (kind != null && !kind.isBlank()) {
            normalizedKind = kind.trim().toUpperCase(Locale.ROOT);
            if (!PROPOSAL_KINDS.contains(normalizedKind)) {
                throw ApiException.badRequest("未知的演进提案类型: " + kind);
            }
        }
        String q = clean(query);
        if (q != null && q.length() > MAX_SEARCH_LENGTH) {
            throw ApiException.badRequest("搜索关键词过长（最多 " + MAX_SEARCH_LENGTH + " 个字符）");
        }
        int pageNumber = page == null ? 0 : page;
        int pageSize = size == null ? DEFAULT_PAGE_SIZE : size;
        if (pageNumber < 0) {
            throw ApiException.badRequest("page 不能小于 0");
        }
        if (pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
            throw ApiException.badRequest("size 必须在 1 到 " + MAX_PAGE_SIZE + " 之间");
        }
        Pageable pageable = PageRequest.of(pageNumber, pageSize,
                Sort.by(Sort.Order.desc("createdAt"), Sort.Order.desc("id")));
        Page<EvolutionProposal> result = proposals.search(tenant(), normalizedStatus, normalizedKind,
                q == null ? null : q.toLowerCase(Locale.ROOT), pageable);
        return new EvolutionDtos.ProposalPage(views(result.getContent()), result.getNumber(), result.getSize(),
                result.getTotalElements(), result.getTotalPages(), result.isFirst(), result.isLast());
    }

    @Transactional(readOnly = true)
    public EvolutionDtos.ProposalView get(UUID id) {
        return view(owned(id));
    }

    /**
     * Aggregate counts are computed in the database. Only PASSED preflights are
     * re-bound to their targets (in one batch) so the overview can distinguish a
     * still-valid pass from a stale one without hydrating the whole proposal table.
     */
    @Transactional(readOnly = true)
    public EvolutionDtos.Overview overview() {
        String tenant = tenant();
        Map<String, Integer> statusCounts = counts(proposals.countByStatus(tenant));
        Map<String, Integer> validationCounts = counts(proposals.countByValidationStatus(tenant));
        Map<String, Integer> byKind = new LinkedHashMap<>();
        Map<String, Integer> rawKinds = counts(proposals.countByKind(tenant));
        for (String kind : List.of(CORRECTION_CERTIFY, USAGE_PROMOTION)) {
            if (rawKinds.containsKey(kind)) {
                byKind.put(kind, rawKinds.get(kind));
            }
        }
        rawKinds.forEach(byKind::putIfAbsent);

        List<Object[]> passed = proposals.findPassedValidationBindings(tenant);
        Set<UUID> targetIds = passed.stream().map(row -> (UUID) row[1]).filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Map<UUID, VerifiedQuery> targets = verifiedQueries.findAllById(targetIds).stream()
                .collect(Collectors.toMap(VerifiedQuery::getId, Function.identity()));
        int freshPassed = 0;
        int stale = 0;
        for (Object[] row : passed) {
            UUID targetId = (UUID) row[1];
            String targetHash = (String) row[3];
            VerifiedQuery target = targets.get(targetId);
            if (target != null && targetHash != null && targetHash.equals(snapshotHash(target))) {
                freshPassed++;
            } else {
                stale++;
            }
        }
        int total = statusCounts.values().stream().mapToInt(Integer::intValue).sum();
        int failed = validationCounts.getOrDefault("FAILED", 0);
        int awaiting = validationCounts.getOrDefault("NOT_VALIDATED", 0);
        return new EvolutionDtos.Overview(total,
                statusCounts.getOrDefault("PENDING", 0),
                statusCounts.getOrDefault("ACCEPTED", 0),
                statusCounts.getOrDefault("PARTIAL", 0),
                statusCounts.getOrDefault("REJECTED", 0),
                statusCounts.getOrDefault("ROLLED_BACK", 0),
                freshPassed, failed, awaiting, stale, byKind, Instant.now());
    }

    /**
     * Reviewer-facing outcome rates, response times and a 14-day action trend.
     * Decisions count when they happened, so an approval followed by a rollback
     * shows both actions on their respective days.
     */
    public EvolutionDtos.Metrics metrics() {
        String tenant = tenant();
        List<EvolutionProposal> all = proposals.findByTenantIdOrderByCreatedAtDesc(tenant);
        EvolutionDtos.Overview overview = overview();
        Instant now = Instant.now();
        LocalDate today = LocalDate.now(ZoneOffset.UTC);
        Map<LocalDate, int[]> days = new LinkedHashMap<>();
        for (int i = 13; i >= 0; i--) {
            days.put(today.minusDays(i), new int[4]);
        }
        Map<String, int[]> actors = new LinkedHashMap<>();
        List<Long> decisionMillis = new ArrayList<>();
        List<Long> rollbackMillis = new ArrayList<>();
        int over24h = 0;
        Long oldestPendingSeconds = null;
        for (EvolutionProposal p : all) {
            if (p.getCreatedAt() != null) {
                int[] bucket = days.get(p.getCreatedAt().atZone(ZoneOffset.UTC).toLocalDate());
                if (bucket != null) {
                    bucket[0]++;
                }
            }
            boolean approved = Set.of("ACCEPTED", "PARTIAL", "ROLLED_BACK").contains(p.getStatus());
            boolean rejected = "REJECTED".equals(p.getStatus());
            if ((approved || rejected) && p.getDecidedAt() != null) {
                if (p.getCreatedAt() != null) {
                    decisionMillis.add(Math.max(0L, Duration.between(p.getCreatedAt(), p.getDecidedAt()).toMillis()));
                }
                LocalDate decisionDay = p.getDecidedAt().atZone(ZoneOffset.UTC).toLocalDate();
                int[] bucket = days.get(decisionDay);
                if (bucket != null) {
                    bucket[approved ? 1 : 2]++;
                }
                String actor = clean(p.getDecidedBy()) == null ? "unknown" : p.getDecidedBy();
                int[] row = actors.computeIfAbsent(actor, ignored -> new int[3]);
                row[approved ? 0 : 1]++;
            }
            if ("ROLLED_BACK".equals(p.getStatus()) && p.getRolledBackAt() != null) {
                rollbackMillis.add(Math.max(0L, Duration.between(p.getDecidedAt() == null
                        ? p.getCreatedAt() : p.getDecidedAt(), p.getRolledBackAt()).toMillis()));
                int[] bucket = days.get(p.getRolledBackAt().atZone(ZoneOffset.UTC).toLocalDate());
                if (bucket != null) {
                    bucket[3]++;
                }
                String actor = clean(p.getRolledBackBy()) == null ? "unknown" : p.getRolledBackBy();
                actors.computeIfAbsent(actor, ignored -> new int[3])[2]++;
            }
            if ("PENDING".equals(p.getStatus()) && p.getCreatedAt() != null) {
                long age = Math.max(0L, Duration.between(p.getCreatedAt(), now).toSeconds());
                if (age > 86400L) {
                    over24h++;
                }
                oldestPendingSeconds = oldestPendingSeconds == null ? age : Math.max(oldestPendingSeconds, age);
            }
        }
        int approvals = overview.accepted() + overview.partiallyAccepted() + overview.rolledBack();
        int decided = overview.accepted() + overview.partiallyAccepted() + overview.rejected();
        double acceptanceRate = decided == 0 ? 0.0
                : round4((overview.accepted() + overview.partiallyAccepted()) / (double) decided);
        double rollbackRate = approvals == 0 ? 0.0 : round4(overview.rolledBack() / (double) approvals);
        List<EvolutionDtos.DayBucket> trend = days.entrySet().stream()
                .map(entry -> new EvolutionDtos.DayBucket(entry.getKey().toString(),
                        entry.getValue()[0], entry.getValue()[1], entry.getValue()[2], entry.getValue()[3]))
                .toList();
        List<EvolutionDtos.ActorThroughput> byActor = actors.entrySet().stream()
                .sorted((a, b) -> Integer.compare(
                        b.getValue()[0] + b.getValue()[1] + b.getValue()[2],
                        a.getValue()[0] + a.getValue()[1] + a.getValue()[2]))
                .map(entry -> new EvolutionDtos.ActorThroughput(entry.getKey(), entry.getValue()[0],
                        entry.getValue()[1], entry.getValue()[2]))
                .toList();
        return new EvolutionDtos.Metrics(overview.total(), overview.pending(), overview.accepted(),
                overview.partiallyAccepted(), overview.rejected(), overview.rolledBack(),
                acceptanceRate, rollbackRate, averageSeconds(decisionMillis), averageSeconds(rollbackMillis),
                over24h, oldestPendingSeconds, overview.validatedPassed(),
                overview.staleValidations(), overview.validatedFailed(), overview.awaitingValidation(),
                overview.byKind(), trend, byActor, now);
    }

    private static double round4(double value) {
        return Math.round(value * 10000.0) / 10000.0;
    }

    private static Double averageSeconds(List<Long> millis) {
        if (millis.isEmpty()) {
            return null;
        }
        return Math.round(millis.stream().mapToLong(Long::longValue).average().orElse(0.0)) / 1000.0;
    }

    // ------------------------------------------------------------------ preflight

    /**
     * Runs a read-only preflight while holding the target write lock, then binds
     * the verdict to the target's complete snapshot. Any later target change
     * makes this pass stale; the reviewer must re-run preflight.
     */
    @Transactional
    public EvolutionDtos.ProposalView validate(UUID id) {
        EvolutionProposal peek = owned(id);
        VerifiedQuery target = verifiedQueries.findForUpdate(peek.getTargetId())
                .orElseThrow(() -> ApiException.notFound("演进目标不存在: " + peek.getTargetId()));
        EvolutionProposal proposal = lockedOwned(id);
        requirePending(proposal, "只有待审核的提案可以预检");
        Instant now = Instant.now();
        String targetState = snapshot(target);
        proposal.setValidatedAt(now);
        proposal.setValidatedTargetState(targetState);
        proposal.setValidatedTargetHash(sha256(targetState));
        Integer rowCount = null;
        Long elapsedMs = null;
        String sqlHash = target.getSqlText() == null ? null : sha256(target.getSqlText());
        List<String> driftedFields = new ArrayList<>();
        try {
            UUID datasourceId = resolveDatasource(target);
            SqlDtos.QueryResult result = jdbcQueries.execute(datasourceId, target.getSqlText(), 100, null,
                    false, false, "evolution-preflight", target.getQuestion(), target.getTags());
            rowCount = result.rowCount();
            elapsedMs = result.elapsedMs();
            boolean sqlOk = "SUCCESS".equals(result.status());
            // A preflight must also prove that the staged hunks still apply to
            // the current baseline. Otherwise a re-validation after a manual
            // edit would show a misleading green pass and only fail on accept.
            for (EvolutionDtos.Hunk hunk : hunks(proposal)) {
                if (!Objects.equals(readField(target, hunk.field()), hunk.before())) {
                    driftedFields.add(hunk.field());
                }
            }
            boolean ok = sqlOk && driftedFields.isEmpty();
            proposal.setValidationStatus(ok ? "PASSED" : "FAILED");
            proposal.setValidatedSqlHash(ok ? validationBinding(datasourceId, target.getSqlText()) : null);
            String message;
            if (!sqlOk) {
                message = "只读预检失败: " + safe(result.message());
            } else if (!driftedFields.isEmpty()) {
                message = "补丁基线已变化（字段 " + String.join("、", driftedFields.stream().distinct().toList())
                        + "），不能应用到当前目标；请恢复基线内容或重新提交反馈";
            } else {
                message = "只读预检通过: rows=" + result.rowCount() + ", elapsedMs=" + result.elapsedMs();
            }
            proposal.setValidationMessage(truncate(message, 1900));
        } catch (RuntimeException error) {
            proposal.setValidationStatus("FAILED");
            proposal.setValidatedSqlHash(null);
            proposal.setValidationMessage(truncate("只读预检失败: " + safe(error.getMessage()), 1900));
        }
        proposals.save(proposal);
        String validationActor = actor();
        recordValidationAttempt(proposal, target, validationActor == null ? "system" : validationActor,
                sqlHash, rowCount, elapsedMs, driftedFields);
        audit.record("EVOLUTION_VALIDATE", "PASSED".equals(proposal.getValidationStatus()) ? "SUCCESS" : "FAILED",
                "EVOLUTION_PROPOSAL", proposal.getId(), target.getDatasourceId(),
                "status=" + proposal.getValidationStatus() + " actor=" + validationActor
                        + " targetHash=" + proposal.getValidatedTargetHash()
                        + " message=" + proposal.getValidationMessage());
        return view(proposal);
    }

    /** Appends the outcome of one preflight run; failures are evidence too. */
    private void recordValidationAttempt(EvolutionProposal proposal, VerifiedQuery target, String validationActor,
                                         String sqlHash, Integer rowCount, Long elapsedMs,
                                         List<String> driftedFields) {
        EvolutionValidationAttempt attempt = new EvolutionValidationAttempt();
        attempt.setTenantId(proposal.getTenantId());
        attempt.setProposalId(proposal.getId());
        attempt.setAttemptNumber(Math.toIntExact(validationAttempts.countByProposalId(proposal.getId()) + 1));
        attempt.setOutcome(proposal.getValidationStatus());
        attempt.setActor(truncate(validationActor, 120));
        attempt.setMessage(proposal.getValidationMessage());
        attempt.setSqlText(target.getSqlText());
        attempt.setSqlHash(sqlHash);
        attempt.setTargetHash(proposal.getValidatedTargetHash());
        attempt.setChangedFields(truncate(String.join(",", driftedFields.stream().distinct().toList()), 1000));
        attempt.setRowCount(rowCount);
        attempt.setElapsedMs(elapsedMs);
        attempt.alignCreatedAt(proposal.getValidatedAt());
        validationAttempts.save(attempt);
    }

    // ------------------------------------------------------------------ decisions

    /**
     * Applies the selected hunks. A decision is rejected as stale when ANY target
     * field changed after preflight, or when a selected hunk's baseline content
     * drifted. All checks happen before the first write, so decisions are atomic.
     */
    @Transactional
    public EvolutionDtos.ProposalView accept(UUID id, EvolutionDtos.AcceptRequest request) {
        EvolutionProposal peek = owned(id);
        VerifiedQuery target = verifiedQueries.findForUpdate(peek.getTargetId())
                .orElseThrow(() -> ApiException.notFound("演进目标不存在: " + peek.getTargetId()));
        EvolutionProposal proposal = lockedOwned(id);
        requireVersion(proposal, request == null ? null : request.expectedLockVersion());
        requirePending(proposal, "只有待审核的提案可以批准");
        if (!"PASSED".equals(proposal.getValidationStatus())) {
            throw new ApiException(HttpStatus.CONFLICT, "EVOLUTION_NOT_VALIDATED",
                    "提案尚未通过只读 SQL 预检，不能应用");
        }
        EvolutionDtos.ValidationFreshness freshness = freshness(proposal, target);
        if (!freshness.current()) {
            throw new ApiException(HttpStatus.CONFLICT, "EVOLUTION_STALE_VALIDATION",
                    "预检结果已失效：" + freshness.message());
        }
        List<EvolutionDtos.Hunk> all = hunks(proposal);
        List<EvolutionDtos.Hunk> selected = select(all, request == null ? null : request.hunkIds());
        String beforeState = snapshot(target);
        for (EvolutionDtos.Hunk hunk : selected) {
            String current = readField(target, hunk.field());
            if (!Objects.equals(current, hunk.before())) {
                throw conflict("EVOLUTION_CONFLICT", "补丁 " + hunk.id()
                        + " 的基线内容已变化（字段 " + hunk.field() + "）");
            }
        }
        for (EvolutionDtos.Hunk hunk : selected) {
            writeField(target, hunk.field(), hunk.after());
        }
        verifiedQueries.save(target);
        String afterState = snapshot(target);
        String actor = actor();
        String note = clean(request == null ? null : request.note());
        Instant now = Instant.now();
        EvolutionRevision revision = appendRevision(proposal, "APPLY", actor, beforeState, afterState, selected,
                "应用 " + selected.size() + "/" + all.size() + " 个补丁: "
                        + String.join(", ", selected.stream().map(EvolutionDtos.Hunk::id).toList()));
        proposal.setStatus(selected.size() == all.size() ? "ACCEPTED" : "PARTIAL");
        proposal.setDecidedBy(actor);
        proposal.setDecidedAt(now);
        proposal.setResolutionNote(truncate(note == null ? "revision=" + revision.getRevisionNumber() : note, 1900));
        proposals.save(proposal);
        audit.record("EVOLUTION_ACCEPT", "SUCCESS", "EVOLUTION_PROPOSAL", proposal.getId(),
                target.getDatasourceId(), "revision=" + revision.getRevisionNumber()
                        + " actor=" + actor + " status=" + proposal.getStatus() + " hunks="
                        + String.join(",", selected.stream().map(EvolutionDtos.Hunk::id).toList()));
        return view(proposal);
    }

    @Transactional
    public EvolutionDtos.ProposalView reject(UUID id, EvolutionDtos.DecisionRequest request) {
        EvolutionProposal peek = owned(id);
        VerifiedQuery target = verifiedQueries.findForUpdate(peek.getTargetId()).orElse(null);
        EvolutionProposal proposal = lockedOwned(id);
        requireVersion(proposal, request == null ? null : request.expectedLockVersion());
        requirePending(proposal, "只有待审核的提案可以驳回");
        String actor = actor();
        String note = clean(request == null ? null : request.note());
        if (note == null) {
            throw ApiException.badRequest("驳回提案必须填写原因");
        }
        Instant now = Instant.now();
        proposal.setStatus("REJECTED");
        proposal.setDecidedBy(actor);
        proposal.setDecidedAt(now);
        proposal.setResolutionNote(truncate(note, 1900));
        if (USAGE_PROMOTION.equals(proposal.getKind()) && target != null) {
            proposal.setDecisionUseCount(target.getUseCount());
        }
        proposals.save(proposal);
        audit.record("EVOLUTION_REJECT", "SUCCESS", "EVOLUTION_PROPOSAL", proposal.getId(),
                target == null ? null : target.getDatasourceId(), "actor=" + actor + " note=" + note);
        return view(proposal);
    }

    /**
     * Restores the hunks from the last APPLY revision after checking content.
     * Rollback is an overlay: the original approval/rejection actor, time and
     * note stay intact, while rollback actor/time/note are recorded separately.
     */
    @Transactional
    public EvolutionDtos.ProposalView rollback(UUID id, EvolutionDtos.DecisionRequest request) {
        EvolutionProposal peek = owned(id);
        VerifiedQuery target = verifiedQueries.findForUpdate(peek.getTargetId())
                .orElseThrow(() -> ApiException.notFound("演进目标不存在: " + peek.getTargetId()));
        EvolutionProposal proposal = lockedOwned(id);
        requireVersion(proposal, request == null ? null : request.expectedLockVersion());
        if (!Set.of("ACCEPTED", "PARTIAL").contains(proposal.getStatus())) {
            throw new ApiException(HttpStatus.CONFLICT, "INVALID_EVOLUTION_STATE",
                    "只有已应用（含部分应用）的提案可以回滚，当前状态: " + proposal.getStatus());
        }
        EvolutionRevision last = revisions.findFirstByProposalIdOrderByRevisionNumberDesc(id)
                .orElseThrow(() -> new ApiException(HttpStatus.CONFLICT, "INVALID_EVOLUTION_STATE",
                        "提案没有可回滚的修订"));
        if (!"APPLY".equals(last.getAction())) {
            throw new ApiException(HttpStatus.CONFLICT, "INVALID_EVOLUTION_STATE", "提案已经回滚");
        }
        List<EvolutionDtos.Hunk> applied = readHunks(last.getPatchesJson());
        for (int i = applied.size() - 1; i >= 0; i--) {
            EvolutionDtos.Hunk hunk = applied.get(i);
            String current = readField(target, hunk.field());
            if (!Objects.equals(current, hunk.after())) {
                throw conflict("EVOLUTION_ROLLBACK_CONFLICT", "补丁 " + hunk.id()
                        + " 对应的资产在批准后已被修改（字段 " + hunk.field() + "），拒绝覆盖较新的修改");
            }
        }
        String beforeState = snapshot(target);
        for (int i = applied.size() - 1; i >= 0; i--) {
            EvolutionDtos.Hunk hunk = applied.get(i);
            writeField(target, hunk.field(), hunk.before());
        }
        verifiedQueries.save(target);
        String afterState = snapshot(target);
        String actor = actor();
        String note = clean(request == null ? null : request.note());
        EvolutionRevision revision = appendRevision(proposal, "ROLLBACK", actor, beforeState, afterState, applied,
                "回滚 " + applied.size() + " 个补丁: "
                        + String.join(", ", applied.stream().map(EvolutionDtos.Hunk::id).toList()));
        Instant now = Instant.now();
        proposal.setStatus("ROLLED_BACK");
        // decidedBy, decidedAt and resolutionNote belong to the original decision and stay immutable here.
        proposal.setRolledBackBy(actor);
        proposal.setRolledBackAt(now);
        proposal.setRollbackNote(note == null ? null : truncate(note, 1900));
        if (USAGE_PROMOTION.equals(proposal.getKind())) {
            proposal.setDecisionUseCount(target.getUseCount());
        }
        proposals.save(proposal);
        audit.record("EVOLUTION_ROLLBACK", "SUCCESS", "EVOLUTION_PROPOSAL", proposal.getId(),
                target.getDatasourceId(), "revision=" + revision.getRevisionNumber()
                        + " actor=" + actor + " hunks="
                        + String.join(",", applied.stream().map(EvolutionDtos.Hunk::id).toList())
                        + (note == null ? "" : " note=" + note));
        return view(proposal);
    }

    // ------------------------------------------------------------------ staging

    private EvolutionProposal stage(String tenant, String kind, UUID targetId, String title, String rationale,
                                    List<EvolutionDtos.Hunk> hunks, Map<String, Object> evidence) {
        String patchesJson = json(hunks);
        // Fingerprint the semantic patch only (id/field/before/after). Reasons and
        // evidence are explanatory and may evolve as a pending signal recurs.
        StringBuilder semantic = new StringBuilder(kind).append('|').append(targetId);
        for (EvolutionDtos.Hunk hunk : hunks) {
            semantic.append('\u001e').append(hunk.id()).append('\u001f').append(hunk.field())
                    .append('\u001f').append(safe(hunk.before())).append('\u001f').append(safe(hunk.after()));
        }
        String fingerprint = sha256(semantic.toString());
        EvolutionProposal existing = proposals
                .findFirstByTenantIdAndFingerprintAndStatusOrderByCreatedAtAsc(tenant, fingerprint, "PENDING")
                .orElse(null);
        Instant now = Instant.now();
        if (existing != null) {
            existing.setOccurrences(existing.getOccurrences() + 1);
            existing.setLastSeenAt(now);
            existing.setEvidenceJson(json(evidence));
            existing.setPatchesJson(patchesJson);
            proposals.save(existing);
            audit.record("EVOLUTION_PROPOSAL_REINFORCED", "SUCCESS", "EVOLUTION_PROPOSAL", existing.getId(),
                    null, "kind=" + kind + " occurrences=" + existing.getOccurrences());
            return existing;
        }
        EvolutionProposal proposal = new EvolutionProposal();
        proposal.setTenantId(tenant);
        proposal.setKind(kind);
        proposal.setTargetType(TARGET_VERIFIED_QUERY);
        proposal.setTargetId(targetId);
        proposal.setTitle(truncate(title, 300));
        proposal.setRationale(rationale);
        proposal.setFingerprint(fingerprint);
        proposal.setPatchesJson(patchesJson);
        proposal.setEvidenceJson(json(evidence));
        proposal.setStatus("PENDING");
        proposal.setValidationStatus("NOT_VALIDATED");
        proposal.setOccurrences(1);
        proposal.setLastSeenAt(now);
        proposals.save(proposal);
        audit.record("EVOLUTION_PROPOSAL_CREATED", "SUCCESS", "EVOLUTION_PROPOSAL", proposal.getId(),
                null, "kind=" + kind + " target=" + targetId);
        return proposal;
    }

    private EvolutionRevision appendRevision(EvolutionProposal proposal, String action, String actor,
                                             String beforeState, String afterState,
                                             List<EvolutionDtos.Hunk> hunks, String summary) {
        int next = revisions.findFirstByProposalIdOrderByRevisionNumberDesc(proposal.getId())
                .map(r -> r.getRevisionNumber() + 1).orElse(1);
        EvolutionRevision revision = new EvolutionRevision();
        revision.setTenantId(proposal.getTenantId());
        revision.setProposalId(proposal.getId());
        revision.setRevisionNumber(next);
        revision.setAction(action);
        revision.setActor(actor);
        revision.setSummary(truncate(summary, 950));
        revision.setPatchesJson(json(hunks));
        revision.setBeforeState(beforeState);
        revision.setAfterState(afterState);
        return revisions.save(revision);
    }

    // ------------------------------------------------------------------ freshness

    /**
     * Compares a stored PASSED preflight with the live target. The snapshot hash
     * covers every content-bearing field, so notes-only edits are stale too.
     */
    private EvolutionDtos.ValidationFreshness freshness(EvolutionProposal proposal, VerifiedQuery target) {
        String status = proposal.getValidationStatus();
        if ("NOT_VALIDATED".equals(status)) {
            return new EvolutionDtos.ValidationFreshness("NOT_VALIDATED", false, List.of(),
                    "尚未执行只读 SQL 预检");
        }
        if ("FAILED".equals(status)) {
            String detail = proposal.getValidationMessage();
            return new EvolutionDtos.ValidationFreshness("FAILED", false, List.of(),
                    detail != null && detail.startsWith("补丁基线已变化")
                            ? detail
                            : "只读预检未通过，需要修复目标后重新预检");
        }
        if (!"PASSED".equals(status)) {
            return new EvolutionDtos.ValidationFreshness("NOT_VALIDATED", false, List.of(), "预检状态未知");
        }
        if (target == null) {
            return new EvolutionDtos.ValidationFreshness("TARGET_MISSING", false, List.of(),
                    "预检目标已不存在");
        }
        String liveState = snapshot(target);
        List<String> changedFields = changedFields(proposal.getValidatedTargetState(), liveState);
        String storedTargetHash = proposal.getValidatedTargetHash();
        if (storedTargetHash == null) {
            return new EvolutionDtos.ValidationFreshness("STALE", false, List.of(),
                    "预检记录缺少目标快照，请重新预检");
        }
        boolean bindingOk;
        try {
            bindingOk = Objects.equals(proposal.getValidatedSqlHash(),
                    validationBinding(resolveDatasource(target), target.getSqlText()));
        } catch (RuntimeException error) {
            bindingOk = false;
        }
        if (!Objects.equals(storedTargetHash, sha256(liveState))) {
            String reason;
            if (changedFields.contains("sqlText") || changedFields.contains("datasourceId") || !bindingOk) {
                reason = changedFields.isEmpty()
                        ? "预检绑定的 SQL 或数据源已不可用，请重新预检"
                        : "目标 SQL 或数据源在预检后发生变化（" + String.join("、", changedFields) + "），请重新预检";
            } else {
                reason = "目标字段在预检后发生变化（" + String.join("、", changedFields) + "），请重新预检";
            }
            return new EvolutionDtos.ValidationFreshness("STALE", false, changedFields, reason);
        }
        if (!bindingOk) {
            return new EvolutionDtos.ValidationFreshness("STALE", false, changedFields,
                    "预检绑定的数据源已不可用，请重新预检");
        }
        return new EvolutionDtos.ValidationFreshness("CURRENT", true, List.of(),
                "预检结果与当前目标一致");
    }

    // ------------------------------------------------------------------ helpers

    private EvolutionProposal owned(UUID id) {
        EvolutionProposal proposal = proposals.findById(id)
                .orElseThrow(() -> ApiException.notFound("演进提案不存在: " + id));
        if (!tenant().equals(proposal.getTenantId())) {
            throw ApiException.notFound("演进提案不存在: " + id);
        }
        return proposal;
    }

    private EvolutionProposal lockedOwned(UUID id) {
        EvolutionProposal proposal = proposals.findForUpdate(id)
                .orElseThrow(() -> ApiException.notFound("演进提案不存在: " + id));
        if (!tenant().equals(proposal.getTenantId())) {
            throw ApiException.notFound("演进提案不存在: " + id);
        }
        return proposal;
    }

    private static void requirePending(EvolutionProposal proposal, String message) {
        if (!"PENDING".equals(proposal.getStatus())) {
            throw new ApiException(HttpStatus.CONFLICT, "INVALID_EVOLUTION_STATE", message);
        }
    }

    /**
     * Optional compare-and-swap token for reviewer decisions. A stale browser tab
     * (or a retry built from an old read) is rejected before any state check or
     * write, so the caller must refresh instead of accidentally deciding new state.
     */
    private static void requireVersion(EvolutionProposal proposal, Long expectedVersion) {
        if (expectedVersion != null && expectedVersion != proposal.getLockVersion()) {
            throw new ApiException(HttpStatus.CONFLICT, "EVOLUTION_VERSION_CONFLICT",
                    "提案已被其他操作更新（当前版本 " + proposal.getLockVersion()
                            + "，期望版本 " + expectedVersion + "），请刷新后重新审阅");
        }
    }

    private String normalizeStatus(String status) {
        String normalized = status == null || status.isBlank() ? null : status.trim().toUpperCase(Locale.ROOT);
        if (normalized != null && !PROPOSAL_STATUSES.contains(normalized)) {
            throw ApiException.badRequest("未知的演进提案状态: " + status);
        }
        return normalized;
    }

    private static Map<String, Integer> counts(List<Object[]> rows) {
        Map<String, Integer> result = new HashMap<>();
        for (Object[] row : rows) {
            if (row[0] != null) {
                result.put(String.valueOf(row[0]), ((Number) row[1]).intValue());
            }
        }
        return result;
    }

    private static List<EvolutionDtos.Hunk> select(List<EvolutionDtos.Hunk> all, List<String> requested) {
        if (requested == null || requested.isEmpty()) {
            return all;
        }
        Map<String, EvolutionDtos.Hunk> byId = new LinkedHashMap<>();
        for (EvolutionDtos.Hunk hunk : all) {
            byId.put(hunk.id(), hunk);
        }
        Set<String> ids = new LinkedHashSet<>();
        for (String id : requested) {
            if (id == null || !byId.containsKey(id)) {
                throw ApiException.badRequest("未知的补丁 hunkId: " + id);
            }
            ids.add(id);
        }
        return ids.stream().map(byId::get).toList();
    }

    private UUID resolveDatasource(VerifiedQuery target) {
        if (target.getDatasourceId() != null) {
            return target.getDatasourceId();
        }
        return datasources.list().stream().findFirst().map(d -> d.id())
                .orElseThrow(() -> new IllegalArgumentException("还没有可用数据源"));
    }

    private static String validationBinding(UUID datasourceId, String sqlText) {
        return sha256(datasourceId + "\n" + safe(sqlText));
    }

    private static String readField(VerifiedQuery target, String field) {
        if (!MUTABLE_FIELDS.contains(field)) {
            throw conflict("EVOLUTION_PATCH_INVALID", "不允许演进字段: " + field);
        }
        return switch (field) {
            case "status" -> target.getStatus();
            case "notes" -> target.getNotes();
            default -> throw conflict("EVOLUTION_PATCH_INVALID", "不允许演进字段: " + field);
        };
    }

    private static void writeField(VerifiedQuery target, String field, String value) {
        if (!MUTABLE_FIELDS.contains(field)) {
            throw conflict("EVOLUTION_PATCH_INVALID", "不允许演进字段: " + field);
        }
        switch (field) {
            case "status" -> {
                if (value == null || value.isBlank()) {
                    throw conflict("EVOLUTION_PATCH_INVALID", "status 不能为空");
                }
                target.setStatus(value.trim().toUpperCase(Locale.ROOT));
            }
            case "notes" -> target.setNotes(value);
            default -> throw conflict("EVOLUTION_PATCH_INVALID", "不允许演进字段: " + field);
        }
    }

    /**
     * Canonical content snapshot. Telemetry such as useCount is deliberately
     * excluded: reuse events must not invalidate a content preflight, while any
     * edit to semantic content or provenance must.
     */
    private Map<String, Object> snapshotMap(VerifiedQuery target) {
        Map<String, Object> state = new LinkedHashMap<>();
        state.put("id", target.getId());
        state.put("question", target.getQuestion());
        state.put("sqlText", target.getSqlText());
        state.put("datasourceId", target.getDatasourceId());
        state.put("metricId", target.getMetricId());
        state.put("entityId", target.getEntityId());
        state.put("status", target.getStatus());
        state.put("notes", target.getNotes());
        state.put("owner", target.getOwner());
        state.put("tags", target.getTags());
        state.put("expectedColumns", target.getExpectedColumns());
        return state;
    }

    private String snapshot(VerifiedQuery target) {
        return json(snapshotMap(target));
    }

    private String snapshotHash(VerifiedQuery target) {
        return sha256(snapshot(target));
    }

    private List<String> changedFields(String storedState, String liveState) {
        if (storedState == null || storedState.isBlank()) {
            return List.of();
        }
        try {
            Map<String, Object> before = objectMapper.readValue(storedState,
                    new TypeReference<LinkedHashMap<String, Object>>() { });
            Map<String, Object> after = objectMapper.readValue(liveState,
                    new TypeReference<LinkedHashMap<String, Object>>() { });
            List<String> changed = new ArrayList<>();
            for (String key : after.keySet()) {
                if (!Objects.equals(before.get(key), after.get(key))) {
                    changed.add(key);
                }
            }
            return changed;
        } catch (Exception error) {
            log.warn("Unreadable validated target snapshot: {}", error.getMessage());
            return List.of();
        }
    }

    private EvolutionDtos.ProposalView view(EvolutionProposal p) {
        List<EvolutionRevision> history = revisions.findByProposalIdOrderByRevisionNumberAsc(p.getId());
        List<EvolutionValidationAttempt> attempts =
                validationAttempts.findByProposalIdOrderByAttemptNumberAsc(p.getId());
        VerifiedQuery target = verifiedQueries.findById(p.getTargetId()).orElse(null);
        return toView(p, history, attempts, target);
    }

    /** Batch builds views with one revision query and one target query for the whole page. */
    private List<EvolutionDtos.ProposalView> views(List<EvolutionProposal> rows) {
        if (rows.isEmpty()) {
            return List.of();
        }
        List<UUID> ids = rows.stream().map(EvolutionProposal::getId).toList();
        Map<UUID, List<EvolutionRevision>> historyByProposal = revisions
                .findByProposalIdInOrderByProposalIdAscRevisionNumberAsc(ids).stream()
                .collect(Collectors.groupingBy(EvolutionRevision::getProposalId, LinkedHashMap::new, Collectors.toList()));
        Map<UUID, List<EvolutionValidationAttempt>> attemptsByProposal = validationAttempts
                .findByProposalIdInOrderByProposalIdAscAttemptNumberAsc(ids).stream()
                .collect(Collectors.groupingBy(EvolutionValidationAttempt::getProposalId, LinkedHashMap::new,
                        Collectors.toList()));
        Set<UUID> targetIds = rows.stream().map(EvolutionProposal::getTargetId).filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Map<UUID, VerifiedQuery> targetById = verifiedQueries.findAllById(targetIds).stream()
                .collect(Collectors.toMap(VerifiedQuery::getId, Function.identity()));
        return rows.stream().map(p -> toView(p, historyByProposal.getOrDefault(p.getId(), List.of()),
                attemptsByProposal.getOrDefault(p.getId(), List.of()),
                targetById.get(p.getTargetId()))).toList();
    }

    private EvolutionDtos.ProposalView toView(EvolutionProposal p, List<EvolutionRevision> history,
                                               List<EvolutionValidationAttempt> attempts, VerifiedQuery target) {
        List<EvolutionDtos.RevisionView> revisionViews = history.stream()
                .map(r -> new EvolutionDtos.RevisionView(r.getId(), r.getProposalId(), r.getRevisionNumber(),
                        r.getAction(), r.getActor(), r.getSummary(), readHunks(r.getPatchesJson()),
                        r.getBeforeState(), r.getAfterState(), r.getCreatedAt()))
                .toList();
        List<EvolutionDtos.ValidationAttemptView> attemptViews = attempts.stream()
                .map(a -> new EvolutionDtos.ValidationAttemptView(a.getId(), a.getProposalId(),
                        a.getAttemptNumber(), a.getOutcome(), a.getActor(), a.getMessage(), a.getSqlText(),
                        a.getSqlHash(), a.getTargetHash(), splitFields(a.getChangedFields()), a.getRowCount(),
                        a.getElapsedMs(), a.getCreatedAt()))
                .toList();
        EvolutionDtos.ValidationFreshness freshness = freshness(p, target);
        EvolutionDtos.TargetContext context = target == null ? null : new EvolutionDtos.TargetContext(
                target.getId(), target.getQuestion(), target.getSqlText(), target.getDatasourceId(),
                target.getStatus(), target.getNotes(), target.getOwner(), target.getTags(),
                target.getUseCount(), target.getUpdatedAt());
        return new EvolutionDtos.ProposalView(p.getId(), p.getKind(), p.getTargetType(), p.getTargetId(),
                p.getTitle(), p.getRationale(), p.getStatus(), p.getValidationStatus(), p.getValidationMessage(),
                p.getValidatedAt(), p.getOccurrences(), p.getLastSeenAt(), p.getDecidedBy(), p.getDecidedAt(),
                p.getResolutionNote(), hunks(p), evidence(p.getEvidenceJson()), revisionViews,
                attemptViews,
                p.getCreatedAt(), p.getUpdatedAt(), freshness, context, p.getRolledBackBy(), p.getRolledBackAt(),
                p.getRollbackNote(), p.getLockVersion());
    }

    private static List<String> splitFields(String value) {
        if (value == null || value.isBlank()) {
            return List.of();
        }
        return List.of(value.split(","));
    }

    private List<EvolutionDtos.Hunk> hunks(EvolutionProposal proposal) {
        return readHunks(proposal.getPatchesJson());
    }

    private List<EvolutionDtos.Hunk> readHunks(String json) {
        try {
            List<EvolutionDtos.Hunk> parsed = objectMapper.readValue(json, new TypeReference<List<EvolutionDtos.Hunk>>() { });
            return parsed == null ? List.of() : parsed;
        } catch (Exception error) {
            log.error("Unreadable evolution patches JSON", error);
            throw new ApiException(HttpStatus.CONFLICT, "EVOLUTION_PATCH_INVALID", "演进补丁记录损坏");
        }
    }

    private Map<String, Object> evidence(String json) {
        if (json == null || json.isBlank()) {
            return Map.of();
        }
        try {
            return objectMapper.readValue(json, new TypeReference<LinkedHashMap<String, Object>>() { });
        } catch (Exception error) {
            log.warn("Unreadable evolution evidence JSON: {}", error.getMessage());
            return Map.of();
        }
    }

    private String json(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (Exception error) {
            throw new IllegalStateException("无法序列化演进补丁", error);
        }
    }

    private static ApiException conflict(String code, String message) {
        return new ApiException(HttpStatus.CONFLICT, code, message);
    }

    private static String tenant() {
        return AuthContext.currentOrSystem().tenantId();
    }

    /** The only trusted actor source: the authenticated principal, never a request field. */
    private static String actor() {
        return truncate(AuthContext.currentOrSystem().userId(), 110);
    }

    private static String clean(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    private static String safe(String value) {
        return value == null ? "" : value;
    }

    private static String truncate(String value, int max) {
        if (value == null) {
            return null;
        }
        return value.length() <= max ? value : value.substring(0, max);
    }

    private static String sha256(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception error) {
            throw new IllegalStateException(error);
        }
    }
}
