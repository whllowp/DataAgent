package com.dataagent.web;

import com.dataagent.service.SelfEvolutionService;
import com.dataagent.web.dto.EvolutionDtos;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

/**
 * Governed self-evolution API. Proposals are signals, not automatic changes:
 * validate (read-only preflight) -> accept/reject (admin) -> rollback (admin).
 * Shares the /api/evolution prefix with the read-only memory/ontology labs.
 */
@RestController
@RequestMapping("/api/evolution")
public class SelfEvolutionController {

    private final SelfEvolutionService evolution;

    public SelfEvolutionController(SelfEvolutionService evolution) {
        this.evolution = evolution;
    }

    @GetMapping("/overview")
    public EvolutionDtos.Overview overview() {
        return evolution.overview();
    }

    @GetMapping("/metrics")
    public EvolutionDtos.Metrics metrics() {
        return evolution.metrics();
    }

    @GetMapping("/proposals")
    public List<EvolutionDtos.ProposalView> proposals(@RequestParam(required = false) String status) {
        return evolution.list(status);
    }

    /**
     * Paginated review queue. Kept alongside the legacy list endpoint so existing
     * clients keep working while dashboards can filter server-side.
     */
    @GetMapping("/proposals/page")
    public EvolutionDtos.ProposalPage proposalsPage(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String kind,
            @RequestParam(required = false, name = "q") String query,
            @RequestParam(required = false) Integer page,
            @RequestParam(required = false) Integer size) {
        return evolution.page(status, kind, query, page, size);
    }

    @GetMapping("/proposals/{id}")
    public EvolutionDtos.ProposalView proposal(@PathVariable UUID id) {
        return evolution.get(id);
    }

    @PostMapping("/proposals/{id}/validate")
    public EvolutionDtos.ProposalView validate(@PathVariable UUID id) {
        return evolution.validate(id);
    }

    @PostMapping("/proposals/{id}/accept")
    public EvolutionDtos.ProposalView accept(@PathVariable UUID id,
                                             @Valid @RequestBody(required = false) EvolutionDtos.AcceptRequest request) {
        return evolution.accept(id, request);
    }

    @PostMapping("/proposals/{id}/reject")
    public EvolutionDtos.ProposalView reject(@PathVariable UUID id,
                                             @Valid @RequestBody(required = false) EvolutionDtos.DecisionRequest request) {
        return evolution.reject(id, request);
    }

    @PostMapping("/proposals/{id}/rollback")
    public EvolutionDtos.ProposalView rollback(@PathVariable UUID id,
                                               @Valid @RequestBody(required = false) EvolutionDtos.DecisionRequest request) {
        return evolution.rollback(id, request);
    }
}
