package com.dataagent.service;

import com.dataagent.web.dto.DecisionDtos;
import org.junit.jupiter.api.Test;

import java.util.LinkedHashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class LocalDecisionModelTest {

    private final LocalDecisionModel model = new LocalDecisionModel();

    private Map<String, Object> state(String text) {
        Map<String, Object> state = new LinkedHashMap<>();
        state.put("text", text);
        return state;
    }

    @Test
    void choiceSelectsOptionWhoseKeywordsAppearInState() {
        Map<String, DecisionDtos.Question> questions = Map.of(
                "spam", new DecisionDtos.Question("choice", "是否垃圾广告",
                        Map.of("spam", "加微信 转账 中奖", "pass", "正常订单 询问价格")));
        Map<String, DecisionDtos.Answer> answers = model.decide(state("加微信领红包 转账"), questions);
        DecisionDtos.Answer answer = answers.get("spam");
        assertNotNull(answer);
        assertEquals("spam", answer.choice());
        assertTrue(answer.probabilities().containsKey("spam"));
        assertTrue(answer.probabilities().containsKey("pass"));
        assertTrue(answer.probabilities().get("spam") > answer.probabilities().get("pass"));
        assertTrue(answer.confidence() > 0.0);
    }

    @Test
    void scoreReturnsNormalizedValueInUnitRange() {
        Map<String, DecisionDtos.Question> questions = Map.of(
                "risk", new DecisionDtos.Question("score", "风险等级",
                        Map.of("低", "普通查询", "高", "全表扫描 笛卡尔积")));
        Map<String, DecisionDtos.Answer> answers = model.decide(state("全表扫描"), questions);
        DecisionDtos.Answer answer = answers.get("risk");
        assertNotNull(answer);
        assertNull(answer.choice());
        assertTrue(answer.score() >= 0.0 && answer.score() <= 1.0);
        assertNotNull(answer.confidence());
    }

    @Test
    void noulReturnsProbabilityInUnitRange() {
        Map<String, DecisionDtos.Question> questions = Map.of(
                "urgent", new DecisionDtos.Question("noul", "是否紧急", Map.of("紧急", "立即 尽快")));
        Map<String, DecisionDtos.Answer> answers = model.decide(state("请立即处理"), questions);
        DecisionDtos.Answer answer = answers.get("urgent");
        assertNotNull(answer);
        assertNull(answer.choice());
        assertNotNull(answer.probability());
        assertTrue(answer.probability() >= 0.0 && answer.probability() <= 1.0);
    }

    @Test
    void emptyCriteriaFallsBackToNeutral() {
        Map<String, DecisionDtos.Question> questions = Map.of(
                "q", new DecisionDtos.Question("choice", "任意", Map.of()));
        Map<String, DecisionDtos.Answer> answers = model.decide(state("whatever"), questions);
        DecisionDtos.Answer answer = answers.get("q");
        assertNotNull(answer);
        assertNull(answer.choice());
        assertEquals(0.0, answer.confidence());
    }
}
