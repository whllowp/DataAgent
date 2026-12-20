package com.dataagent.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;

import java.util.UUID;

/** Append-only record of an applied or rolled-back evolution. */
@Entity
@Table(name = "evolution_revision")
public class EvolutionRevision extends BaseEntity {

    @Column(name = "tenant_id", nullable = false, length = 80)
    private String tenantId = "default";
    @Column(name = "proposal_id", nullable = false)
    private UUID proposalId;
    @Column(name = "revision_number", nullable = false)
    private int revisionNumber;
    @Column(nullable = false, length = 20)
    private String action;
    @Column(nullable = false, length = 120)
    private String actor;
    @Column(nullable = false, length = 1000)
    private String summary;
    @Column(name = "patches_json", nullable = false, columnDefinition = "TEXT")
    private String patchesJson;
    @Column(name = "before_state", nullable = false, columnDefinition = "TEXT")
    private String beforeState;
    @Column(name = "after_state", nullable = false, columnDefinition = "TEXT")
    private String afterState;

    public String getTenantId() { return tenantId; }
    public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public UUID getProposalId() { return proposalId; }
    public void setProposalId(UUID proposalId) { this.proposalId = proposalId; }
    public int getRevisionNumber() { return revisionNumber; }
    public void setRevisionNumber(int revisionNumber) { this.revisionNumber = revisionNumber; }
    public String getAction() { return action; }
    public void setAction(String action) { this.action = action; }
    public String getActor() { return actor; }
    public void setActor(String actor) { this.actor = actor; }
    public String getSummary() { return summary; }
    public void setSummary(String summary) { this.summary = summary; }
    public String getPatchesJson() { return patchesJson; }
    public void setPatchesJson(String patchesJson) { this.patchesJson = patchesJson; }
    public String getBeforeState() { return beforeState; }
    public void setBeforeState(String beforeState) { this.beforeState = beforeState; }
    public String getAfterState() { return afterState; }
    public void setAfterState(String afterState) { this.afterState = afterState; }
}
