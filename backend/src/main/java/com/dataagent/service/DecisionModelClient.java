package com.dataagent.service;

import com.dataagent.config.DataAgentProperties;
import com.dataagent.web.ApiException;
import com.dataagent.web.dto.DecisionDtos;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Cloud decision-model client. Calls the Qianwen Token Plan decision model
 * {@code POST /compatible-mode/v1/systemone} with an arbitrary {@code state},
 * a model name, and typed {@code questions}; returns structured answers
 * (choice + probabilities + confidence). Mirrors {@link DolphinSchedulerClient}
 * HTTP conventions (connect timeout, per-request timeout, badGateway on failure).
 */
@Service
public class DecisionModelClient {

    private final DataAgentProperties properties;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient;

    public DecisionModelClient(DataAgentProperties properties, ObjectMapper objectMapper) {
        this.properties = properties;
        this.objectMapper = objectMapper;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(5))
                .build();
    }

    public Map<String, DecisionDtos.Answer> decide(Map<String, Object> state,
                                                   Map<String, DecisionDtos.Question> questions,
                                                   String modelOverride,
                                                   Map<String, Object> image,
                                                   List<Map<String, Object>> images) {
        DataAgentProperties.Decision config = properties.getDecision();
        String baseUrl = config.getBaseUrl();
        if (baseUrl == null || baseUrl.isBlank()) {
            throw ApiException.badRequest("决策模型 base-url 未配置（dataagent.decision.base-url）");
        }
        String apiKey = config.getApiKey();
        if (apiKey == null || apiKey.isBlank()) {
            throw ApiException.badRequest("决策模型 API Key 未配置（dataagent.decision.api-key）");
        }
        String root = baseUrl.replaceAll("/+$", "");
        String url = root + "/compatible-mode/v1/systemone";
        String model = (modelOverride == null || modelOverride.isBlank())
                ? config.getModel() : modelOverride;

        ObjectNode payload = objectMapper.createObjectNode();
        payload.set("state", state == null ? objectMapper.createObjectNode()
                : objectMapper.valueToTree(state));
        payload.put("model", model);
        ObjectNode questionsNode = payload.putObject("questions");
        if (questions != null) {
            for (Map.Entry<String, DecisionDtos.Question> entry : questions.entrySet()) {
                DecisionDtos.Question question = entry.getValue();
                ObjectNode questionNode = questionsNode.putObject(entry.getKey());
                if (question.type() != null) {
                    questionNode.put("type", question.type());
                }
                if (question.instructions() != null) {
                    questionNode.put("instructions", question.instructions());
                }
                if (question.criteria() != null) {
                    questionNode.set("criteria", objectMapper.valueToTree(question.criteria()));
                }
            }
        }
        if (image != null) {
            payload.set("image", objectMapper.valueToTree(image));
        }
        if (images != null && !images.isEmpty()) {
            payload.set("images", objectMapper.valueToTree(images));
        }

        JsonNode response = post(url, apiKey, payload);
        return parseAnswers(response);
    }

    private JsonNode post(String url, String apiKey, ObjectNode payload) {
        try {
            HttpRequest request = HttpRequest.newBuilder(URI.create(url))
                    .timeout(Duration.ofSeconds(15))
                    .header("Authorization", "Bearer " + apiKey)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(payload.toString()))
                    .build();
            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                throw ApiException.badGateway("决策模型 HTTP " + response.statusCode()
                        + ": " + truncate(response.body(), 300), null);
            }
            return objectMapper.readTree(response.body());
        } catch (ApiException error) {
            throw error;
        } catch (Exception error) {
            throw ApiException.badGateway("决策模型请求失败: " + error.getMessage(), error);
        }
    }

    Map<String, DecisionDtos.Answer> parseAnswers(JsonNode response) {
        Map<String, DecisionDtos.Answer> answers = new LinkedHashMap<>();
        if (response == null || !response.isObject()) {
            return answers;
        }
        JsonNode answersNode = response.path("answers");
        if (!answersNode.isObject()) {
            return answers;
        }
        Iterator<Map.Entry<String, JsonNode>> fields = answersNode.fields();
        while (fields.hasNext()) {
            Map.Entry<String, JsonNode> field = fields.next();
            answers.put(field.getKey(), parseAnswer(field.getValue()));
        }
        return answers;
    }

    private DecisionDtos.Answer parseAnswer(JsonNode node) {
        if (node == null || !node.isObject()) {
            return null;
        }
        String type = node.path("type").isTextual() ? node.path("type").asText() : null;
        String choice = node.path("choice").isTextual() ? node.path("choice").asText() : null;
        Double confidence = node.path("confidence").isNumber() ? node.path("confidence").asDouble() : null;
        Double score = node.path("score").isNumber() ? node.path("score").asDouble() : null;
        Double probability = null;
        JsonNode noulNode = node.path("noul");
        if (noulNode.isNumber()) {
            probability = noulNode.asDouble();
        } else {
            JsonNode probabilityNode = node.path("probability");
            if (probabilityNode.isNumber()) {
                probability = probabilityNode.asDouble();
            }
        }
        Map<String, Double> probabilities = new LinkedHashMap<>();
        JsonNode probabilitiesNode = node.path("probabilities");
        if (probabilitiesNode.isObject()) {
            Iterator<Map.Entry<String, JsonNode>> fields = probabilitiesNode.fields();
            while (fields.hasNext()) {
                Map.Entry<String, JsonNode> field = fields.next();
                if (field.getValue().isNumber()) {
                    probabilities.put(field.getKey(), field.getValue().asDouble());
                }
            }
        }
        Map<String, String> legend = new LinkedHashMap<>();
        JsonNode legendNode = node.path("legend");
        if (legendNode.isObject()) {
            Iterator<Map.Entry<String, JsonNode>> fields = legendNode.fields();
            while (fields.hasNext()) {
                Map.Entry<String, JsonNode> field = fields.next();
                if (field.getValue().isTextual()) {
                    legend.put(field.getKey(), field.getValue().asText());
                }
            }
        }
        return new DecisionDtos.Answer(type, choice, probabilities, confidence, score, probability, legend);
    }

    private String truncate(String value, int max) {
        if (value == null) {
            return "";
        }
        return value.length() <= max ? value : value.substring(0, max);
    }
}
