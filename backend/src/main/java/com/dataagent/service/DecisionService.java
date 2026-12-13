package com.dataagent.service;

import com.dataagent.config.DataAgentProperties;
import com.dataagent.web.ApiException;
import com.dataagent.web.dto.DecisionDtos;
import org.springframework.stereotype.Service;

import java.util.Map;

/**
 * Decision-model facade. Routes a {@link DecisionDtos.DecisionRequest} to either
 * the local rule-based model or the cloud decision model (Qianwen
 * {@code decision-model}), so DataAgent supports both without changing
 * the caller contract.
 */
@Service
public class DecisionService {

    private final DataAgentProperties properties;
    private final LocalDecisionModel localModel;
    private final DecisionModelClient cloudClient;
    private final AuditService audit;

    public DecisionService(DataAgentProperties properties, LocalDecisionModel localModel,
                           DecisionModelClient cloudClient, AuditService audit) {
        this.properties = properties;
        this.localModel = localModel;
        this.cloudClient = cloudClient;
        this.audit = audit;
    }

    public DecisionDtos.DecisionResult decide(DecisionDtos.DecisionRequest request) {
        long start = System.nanoTime();
        if (request == null || request.questions() == null || request.questions().isEmpty()) {
            throw ApiException.badRequest("questions 不能为空");
        }
        String provider = resolveProvider(request.provider());
        Map<String, DecisionDtos.Answer> answers;
        String model;
        if ("cloud".equals(provider)) {
            model = request.model() == null ? properties.getDecision().getModel() : request.model();
            answers = cloudClient.decide(request.state(), request.questions(), model,
                    request.image(), request.images());
        } else {
            model = "local-rules";
            answers = localModel.decide(request.state(), request.questions());
        }
        long elapsedMs = (System.nanoTime() - start) / 1_000_000;
        audit.record("DECISION_EVALUATE", "SUCCESS", "DECISION", null, null,
                "provider=" + provider + " questions=" + request.questions().size());
        return new DecisionDtos.DecisionResult(provider, model, answers, elapsedMs);
    }

    public DecisionDtos.DecisionStatus status() {
        DataAgentProperties.Decision config = properties.getDecision();
        boolean apiKeyConfigured = config.getApiKey() != null && !config.getApiKey().isBlank();
        return new DecisionDtos.DecisionStatus(config.isEnabled(), config.getProvider(),
                config.getBaseUrl(), config.getModel(), apiKeyConfigured, config.getConfidenceThreshold());
    }

    private String resolveProvider(String requested) {
        String provider = requested == null || requested.isBlank()
                ? properties.getDecision().getProvider() : requested;
        String normalized = provider == null ? "" : provider.trim().toLowerCase();
        if ("cloud".equals(normalized)) {
            if (!properties.getDecision().isEnabled()) {
                throw ApiException.serviceUnavailable("云决策模型未启用（dataagent.decision.enabled=false）");
            }
            return "cloud";
        }
        if ("local".equals(normalized) || normalized.isBlank()) {
            return "local";
        }
        throw ApiException.badRequest("provider 必须是 local 或 cloud，收到: " + requested);
    }
}
