package com.dataagent.web;

import com.dataagent.service.DecisionService;
import com.dataagent.web.dto.DecisionDtos;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Decision-model endpoints. {@code POST /api/decision} evaluates typed questions
 * against a state; {@code GET /api/decision/status} reports which provider is
 * active and whether a cloud API key is configured.
 */
@RestController
@RequestMapping("/api/decision")
public class DecisionController {

    private final DecisionService decision;

    public DecisionController(DecisionService decision) {
        this.decision = decision;
    }

    @PostMapping
    public DecisionDtos.DecisionResult decide(@RequestBody DecisionDtos.DecisionRequest request) {
        return decision.decide(request);
    }

    @GetMapping("/status")
    public DecisionDtos.DecisionStatus status() {
        return decision.status();
    }
}
