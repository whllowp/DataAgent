package com.dataagent.service;

import com.dataagent.web.dto.DecisionDtos;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Deterministic rule-based decision model. It implements the same
 * {@code choice}/{@code score}/{@code noul} contract as the cloud decision model,
 * using keyword matching between the flattened {@code state} text and each
 * question's criteria option names/descriptions. This is the offline baseline:
 * it needs no network and no API key, so the decision capability always works.
 */
@Component
public class LocalDecisionModel {

    public Map<String, DecisionDtos.Answer> decide(Map<String, Object> state,
                                                   Map<String, DecisionDtos.Question> questions) {
        String text = flatten(state).toLowerCase(Locale.ROOT);
        Map<String, DecisionDtos.Answer> answers = new LinkedHashMap<>();
        if (questions == null) {
            return answers;
        }
        for (Map.Entry<String, DecisionDtos.Question> entry : questions.entrySet()) {
            DecisionDtos.Question question = entry.getValue();
            String type = question.type() == null ? "choice" : question.type().toLowerCase(Locale.ROOT);
            answers.put(entry.getKey(), switch (type) {
                case "score" -> score(question, text);
                case "noul" -> noul(question, text);
                default -> choice(question, text);
            });
        }
        return answers;
    }

    private DecisionDtos.Answer choice(DecisionDtos.Question question, String text) {
        Map<String, String> criteria = question.criteria() == null ? Map.of() : question.criteria();
        if (criteria.isEmpty()) {
            return new DecisionDtos.Answer("choice", null, Map.of(), 0.0, null, null, null);
        }
        Map<String, Double> scores = new LinkedHashMap<>();
        for (Map.Entry<String, String> entry : criteria.entrySet()) {
            scores.put(entry.getKey(), optionScore(entry.getKey(), entry.getValue(), text));
        }
        double total = scores.values().stream().mapToDouble(Double::doubleValue).sum();
        String best = null;
        double bestScore = -1.0;
        Map<String, Double> probabilities = new LinkedHashMap<>();
        for (Map.Entry<String, Double> entry : scores.entrySet()) {
            double probability = total == 0.0 ? 1.0 / scores.size() : entry.getValue() / total;
            probabilities.put(entry.getKey(), round(probability));
            if (entry.getValue() > bestScore) {
                bestScore = entry.getValue();
                best = entry.getKey();
            }
        }
        double confidence = total == 0.0 ? 0.0 : Math.min(0.99, bestScore / total);
        return new DecisionDtos.Answer("choice", best, probabilities, round(confidence), null, null, null);
    }

    private DecisionDtos.Answer score(DecisionDtos.Question question, String text) {
        Map<String, String> criteria = question.criteria() == null ? Map.of() : question.criteria();
        if (criteria.isEmpty()) {
            return new DecisionDtos.Answer("score", null, null, 0.0, 0.5, null, null);
        }
        List<String> levels = new ArrayList<>(criteria.keySet());
        double bestScore = -1.0;
        int bestIdx = 0;
        for (int i = 0; i < levels.size(); i++) {
            double value = optionScore(levels.get(i), criteria.get(levels.get(i)), text);
            if (value > bestScore) {
                bestScore = value;
                bestIdx = i;
            }
        }
        double scoreValue = levels.size() == 1 ? 0.0 : (double) bestIdx / (levels.size() - 1);
        double confidence = bestScore > 0.0 ? Math.min(0.9, 0.4 + bestScore * 0.1) : 0.0;
        return new DecisionDtos.Answer("score", null, null, round(confidence), round(scoreValue), null, null);
    }

    private DecisionDtos.Answer noul(DecisionDtos.Question question, String text) {
        Map<String, String> criteria = question.criteria() == null ? Map.of() : question.criteria();
        if (criteria.isEmpty()) {
            return new DecisionDtos.Answer("noul", null, null, 0.0, null, 0.5, null);
        }
        int matched = 0;
        int totalTokens = 0;
        for (Map.Entry<String, String> entry : criteria.entrySet()) {
            if (text.contains(entry.getKey().toLowerCase(Locale.ROOT))) {
                matched++;
            }
            for (String token : tokens(entry.getValue())) {
                totalTokens++;
                if (text.contains(token)) {
                    matched++;
                }
            }
        }
        double probability = totalTokens == 0 ? 0.5
                : Math.min(1.0, Math.max(0.0, (double) matched / Math.max(1, totalTokens)));
        double confidence = Math.min(0.9, 0.3 + matched * 0.1);
        return new DecisionDtos.Answer("noul", null, null, round(confidence), null, round(probability), null);
    }

    private double optionScore(String option, String description, String text) {
        double score = 0.0;
        if (option != null && !option.isBlank()) {
            score += 2.0 * count(text, option.toLowerCase(Locale.ROOT));
        }
        if (description != null) {
            for (String token : tokens(description)) {
                score += count(text, token);
            }
        }
        return score;
    }

    private List<String> tokens(String value) {
        List<String> result = new ArrayList<>();
        if (value == null) {
            return result;
        }
        // \p{L}\p{N} keeps every Unicode letter (incl. CJK) and digit as a token
        // character; anything else (space, punctuation, emoji) is a separator.
        for (String token : value.toLowerCase(Locale.ROOT).split("[^\\p{L}\\p{N}]+")) {
            if (token.length() >= 2) {
                result.add(token);
            }
        }
        return result;
    }

    private int count(String text, String token) {
        if (token == null || token.isEmpty()) {
            return 0;
        }
        int count = 0;
        int index = 0;
        while ((index = text.indexOf(token, index)) >= 0) {
            count++;
            index += token.length();
        }
        return count;
    }

    private String flatten(Object value) {
        StringBuilder builder = new StringBuilder();
        append(builder, value);
        return builder.toString();
    }

    private void append(StringBuilder builder, Object value) {
        if (value == null) {
            return;
        }
        if (value instanceof Map<?, ?> map) {
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                append(builder, entry.getKey());
                append(builder, entry.getValue());
            }
        } else if (value instanceof Iterable<?> iterable) {
            for (Object item : iterable) {
                append(builder, item);
            }
        } else if (value instanceof Object[] array) {
            for (Object item : array) {
                append(builder, item);
            }
        } else {
            builder.append(value).append(' ');
        }
    }

    private double round(double value) {
        return Math.round(value * 1000.0) / 1000.0;
    }
}
