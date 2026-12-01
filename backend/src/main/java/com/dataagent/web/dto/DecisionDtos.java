package com.dataagent.web.dto;

import java.util.Map;

/**
 * Decision-model DTOs. A decision model takes arbitrary structured {@code state}
 * plus a set of typed {@code questions} and returns structured {@code answers}
 * (choice / probabilities / confidence for {@code choice}, a 0..1 {@code score}
 * for {@code score}, a 0..1 {@code probability} for {@code noul}).
 *
 * <p>The contract mirrors the Qianwen Token Plan decision model
 * ({@code POST /compatible-mode/v1/systemone}, model {@code decision-model-preview}).
 */
public final class DecisionDtos {

    private DecisionDtos() {
    }

    /** One typed question. {@code type} is {@code choice} | {@code score} | {@code noul}. */
    public record Question(String type, String instructions, Map<String, String> criteria) {
    }

    /**
     * A decision request. {@code provider} may be {@code local} (rule-based, no
     * network), {@code cloud} (Qianwen decision model), or omitted to auto-select
     * (cloud when enabled and an API key is configured, else local).
     */
    public record DecisionRequest(
            Map<String, Object> state,
            Map<String, Question> questions,
            String provider,
            String model) {
    }

    /** One structured answer. Only the fields relevant to the question type are populated. */
    public record Answer(
            String type,
            String choice,
            Map<String, Double> probabilities,
            Double confidence,
            Double score,
            Double probability) {
    }

    /** Result of one decision call. */
    public record DecisionResult(
            String provider,
            String model,
            Map<String, Answer> answers,
            long elapsedMs) {
    }

    /** Current decision-model configuration surface (no secrets). */
    public record DecisionStatus(
            boolean enabled,
            String provider,
            String baseUrl,
            String model,
            boolean apiKeyConfigured,
            double confidenceThreshold) {
    }
}
