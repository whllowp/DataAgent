package com.dataagent.service;

import com.dataagent.domain.AgentFeedback;
import com.dataagent.repository.AgentFeedbackRepository;
import com.dataagent.security.AuthContext;
import com.dataagent.web.ApiException;
import com.dataagent.web.dto.FeedbackDtos;
import com.dataagent.web.dto.MemoryDtos;
import com.dataagent.web.dto.VerifiedQueryDtos;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

@Service
public class FeedbackService {

    private final AgentFeedbackRepository feedbacks;
    private final MemoryService memories;
    private final VerifiedQueryService verifiedQueries;
    private final AuditService audit;
    private final SelfEvolutionService selfEvolution;

    public FeedbackService(AgentFeedbackRepository feedbacks, MemoryService memories,
                           VerifiedQueryService verifiedQueries, AuditService audit,
                           SelfEvolutionService selfEvolution) {
        this.feedbacks = feedbacks;
        this.memories = memories;
        this.verifiedQueries = verifiedQueries;
        this.audit = audit;
        this.selfEvolution = selfEvolution;
    }

    /**
     * Captures a correction as memory + draft verified query + governed evolution
     * proposal. Submissions are idempotent: an explicit submissionKey (or, when
     * absent, a deterministic fingerprint of the normalized payload) maps a
     * replay to the original feedback without duplicating memory, draft queries,
     * or proposals. Replays are counted and audited instead.
     */
    @Transactional
    public FeedbackDtos.Result submit(FeedbackDtos.Request request) {
        String tenant = AuthContext.currentOrSystem().tenantId();
        // Request-body reviewer is retained only for API compatibility; all
        // attribution uses the authenticated principal.
        String actor = truncate(AuthContext.currentOrSystem().userId(), 110);
        String explicitKey = clean(request.submissionKey());
        String contentFingerprint = contentFingerprint(request);
        String submissionKey = explicitKey == null
                ? sha256("content\u001f" + tenant + "\u001f" + contentFingerprint)
                : sha256("client\u001f" + tenant + "\u001f" + explicitKey);
        Optional<AgentFeedback> existing = feedbacks.findBySubmissionKey(submissionKey);
        if (existing.isPresent()) {
            return replay(existing.get(), request, tenant, actor, explicitKey != null, submissionKey);
        }

        AgentFeedback feedback = new AgentFeedback();
        feedback.setSessionId(clean(request.sessionId()));
        feedback.setQuestion(request.question().trim());
        feedback.setOriginalSql(request.originalSql());
        feedback.setCorrectedSql(request.correctedSql());
        feedback.setCorrection(request.correction().trim());
        feedback.setRating(request.rating());
        feedback.setNotes(request.notes());
        feedback.setDatasourceId(request.datasourceId());
        feedback.setMetricId(request.metricId());
        feedback.setEntityId(request.entityId());
        feedback.setDomain(clean(request.domain()));
        feedback.setSubmissionKey(submissionKey);
        feedback.setReplayCount(1);
        feedbacks.save(feedback);

        String key = "feedback." + sha256(request.question() + "|" + request.correction()).substring(0, 16);
        String scope = request.domain() == null || request.domain().isBlank() ? "GLOBAL" : "DOMAIN";
        MemoryDtos.CaptureResult memoryResult = memories.capture(new MemoryDtos.CaptureRequest(
                scope,
                request.domain(),
                "DECISION",
                key,
                request.correction().trim(),
                "FEEDBACK",
                85,
                75,
                "feedback,correction",
                actor,
                null,
                false,
                null,
                null
        ));
        feedback.setMemoryId(memoryResult.memory().id());

        VerifiedQueryDtos.View verified = null;
        UUID evolutionProposalId = null;
        if (request.correctedSql() != null && !request.correctedSql().isBlank()) {
            verified = verifiedQueries.create(new VerifiedQueryDtos.Request(
                    request.question().trim(),
                    request.correctedSql(),
                    request.datasourceId(),
                    request.metricId(),
                    request.entityId(),
                    "feedback,correction",
                    "DRAFT",
                    actor,
                    request.notes() == null ? request.correction() : request.notes(),
                    null
            ));
            feedback.setVerifiedQueryId(verified.id());
            feedbacks.saveAndFlush(feedback);
            var proposal = selfEvolution.suggestFromFeedback(feedback.getId(), verified, request.correction(),
                    request.notes(), request.sessionId(), request.rating());
            evolutionProposalId = proposal == null ? null : proposal.id();
            feedback.setEvolutionProposalId(evolutionProposalId);
        }
        feedbacks.save(feedback);
        audit.record("FEEDBACK_SUBMIT", "SUCCESS", "FEEDBACK", feedback.getId(), request.datasourceId(),
                "memoryId=" + feedback.getMemoryId() + " verifiedQueryId=" + feedback.getVerifiedQueryId()
                        + " proposalId=" + evolutionProposalId + " actor=" + actor);
        return new FeedbackDtos.Result(view(feedback), memoryResult.memory(), verified,
                memoryResult.conflicts(), evolutionProposalId, false, feedback.getReplayCount());
    }

    @Transactional(readOnly = true)
    public List<FeedbackDtos.View> recent() {
        return feedbacks.findTop50ByOrderByCreatedAtDesc().stream().map(this::view).toList();
    }

    private FeedbackDtos.Result replay(AgentFeedback existing, FeedbackDtos.Request request, String tenant,
                                       String actor, boolean explicitKey, String submissionKey) {
        // An explicit idempotency key must not silently return a different payload.
        // Content-fingerprinted keys are equal only for identical payloads anyway.
        if (explicitKey && existing.getSubmissionKey() != null
                && !contentFingerprint(request).equals(replayFingerprint(existing))) {
            throw new ApiException(HttpStatus.CONFLICT, "FEEDBACK_IDEMPOTENCY_CONFLICT",
                    "该 submissionKey 已用于不同内容的反馈，请为新反馈生成新的标识");
        }
        existing.setReplayCount(existing.getReplayCount() + 1);
        feedbacks.save(existing);
        MemoryDtos.MemoryView memory = existing.getMemoryId() == null ? null : memories.get(existing.getMemoryId());
        VerifiedQueryDtos.View verified = existing.getVerifiedQueryId() == null
                ? null : verifiedQueries.get(existing.getVerifiedQueryId());
        audit.record("FEEDBACK_REPLAY", "SUCCESS", "FEEDBACK", existing.getId(), existing.getDatasourceId(),
                "replayCount=" + existing.getReplayCount() + " actor=" + actor);
        return new FeedbackDtos.Result(view(existing), memory, verified, List.of(),
                existing.getEvolutionProposalId(), true, existing.getReplayCount());
    }

    private FeedbackDtos.View view(AgentFeedback feedback) {
        return new FeedbackDtos.View(feedback.getId(), feedback.getSessionId(), feedback.getQuestion(),
                feedback.getOriginalSql(), feedback.getCorrectedSql(), feedback.getCorrection(),
                feedback.getRating(), feedback.getNotes(), feedback.getDatasourceId(),
                feedback.getMetricId(), feedback.getEntityId(), feedback.getMemoryId(),
                feedback.getVerifiedQueryId(), feedback.getReplayCount(), feedback.getCreatedAt());
    }

    private static String contentFingerprint(FeedbackDtos.Request request) {
        return String.join("\u001f",
                Objects.toString(clean(request.sessionId()), ""),
                request.question().trim(),
                Objects.toString(request.originalSql(), ""),
                Objects.toString(request.correctedSql(), ""),
                request.correction().trim(),
                Objects.toString(request.rating(), ""),
                Objects.toString(request.notes(), ""),
                Objects.toString(request.datasourceId(), ""),
                Objects.toString(request.metricId(), ""),
                Objects.toString(request.entityId(), ""),
                Objects.toString(clean(request.domain()), ""));
    }

    private static String replayFingerprint(AgentFeedback feedback) {
        return String.join("\u001f",
                Objects.toString(feedback.getSessionId(), ""),
                feedback.getQuestion(),
                Objects.toString(feedback.getOriginalSql(), ""),
                Objects.toString(feedback.getCorrectedSql(), ""),
                feedback.getCorrection(),
                Objects.toString(feedback.getRating(), ""),
                Objects.toString(feedback.getNotes(), ""),
                Objects.toString(feedback.getDatasourceId(), ""),
                Objects.toString(feedback.getMetricId(), ""),
                Objects.toString(feedback.getEntityId(), ""),
                Objects.toString(feedback.getDomain(), ""));
    }

    private static String clean(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }

    private static String truncate(String value, int max) {
        return value == null || value.length() <= max ? value : value.substring(0, max);
    }

    private static String sha256(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
