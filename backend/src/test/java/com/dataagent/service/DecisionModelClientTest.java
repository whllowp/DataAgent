package com.dataagent.service;

import com.dataagent.config.DataAgentProperties;
import com.dataagent.web.dto.DecisionDtos;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class DecisionModelClientTest {

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Test
    void parsesChoiceAnswerWithProbabilitiesAndConfidence() throws Exception {
        String body = "{\"answers\":{\"spam\":{\"choice\":\"spam\","
                + "\"probabilities\":{\"spam\":0.92,\"pass\":0.08},\"confidence\":0.94}}}";
        JsonNode response = objectMapper.readTree(body);
        var client = new DecisionModelClient(new DataAgentProperties(), objectMapper);
        Map<String, DecisionDtos.Answer> answers = client.parseAnswers(response);
        DecisionDtos.Answer answer = answers.get("spam");
        assertNotNull(answer);
        assertEquals("spam", answer.choice());
        assertEquals(0.92, answer.probabilities().get("spam"));
        assertEquals(0.94, answer.confidence());
    }

    @Test
    void postsSystemonePayloadAndParsesAnswers() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/compatible-mode/v1/systemone", exchange -> {
            String requestBody = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            JsonNode payload = objectMapper.readTree(requestBody);
            assertTrue(payload.path("state").path("text").asText().contains("加微信"));
            assertEquals("decision-model", payload.path("model").asText());
            assertEquals("choice", payload.path("questions").path("spam").path("type").asText());
            assertTrue(payload.path("image").path("url").asText().contains("dog_and_girl"));
            String responseBody = "{\"answers\":{\"spam\":{\"choice\":\"spam\","
                    + "\"probabilities\":{\"spam\":0.9,\"pass\":0.1},\"confidence\":0.93}}}";
            byte[] bytes = responseBody.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        server.start();
        try {
            var props = new DataAgentProperties();
            props.getDecision().setEnabled(true);
            props.getDecision().setBaseUrl("http://127.0.0.1:" + server.getAddress().getPort());
            props.getDecision().setApiKey("sk-sp-test");
            var client = new DecisionModelClient(props, objectMapper);
            Map<String, DecisionDtos.Question> questions = Map.of(
                    "spam", new DecisionDtos.Question("choice", "是否垃圾广告",
                            Map.of("spam", "广告", "pass", "正常")));
            Map<String, DecisionDtos.Answer> answers = client.decide(
                    Map.of("text", "加微信领红包"), questions, null,
                    Map.of("url", "https://example.com/dog_and_girl.jpeg"), null);
            assertEquals("spam", answers.get("spam").choice());
        } finally {
            server.stop(0);
        }
    }

    @Test
    void parsesNoulScoreAndLegendFields() throws Exception {
        String body = "{\"answers\":{"
                + "\"sentiment\":{\"type\":\"score\",\"score\":0.67,"
                + "\"legend\":{\"0\":\"差\",\"1\":\"中\",\"2\":\"好\"},\"confidence\":0.9},"
                + "\"toxic\":{\"type\":\"noul\",\"noul\":0.23,\"confidence\":0.88}}}";
        JsonNode response = objectMapper.readTree(body);
        var client = new DecisionModelClient(new DataAgentProperties(), objectMapper);
        Map<String, DecisionDtos.Answer> answers = client.parseAnswers(response);

        DecisionDtos.Answer score = answers.get("sentiment");
        assertEquals("score", score.type());
        assertEquals(0.67, score.score());
        assertEquals("中", score.legend().get("1"));

        DecisionDtos.Answer noul = answers.get("toxic");
        assertEquals("noul", noul.type());
        assertEquals(0.23, noul.probability());
    }
}
