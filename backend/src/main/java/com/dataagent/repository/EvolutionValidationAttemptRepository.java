package com.dataagent.repository;

import com.dataagent.domain.EvolutionValidationAttempt;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;
import java.util.UUID;

public interface EvolutionValidationAttemptRepository extends JpaRepository<EvolutionValidationAttempt, UUID> {

    List<EvolutionValidationAttempt> findByProposalIdOrderByAttemptNumberAsc(UUID proposalId);

    /** Batch history load for a proposal page; callers group by proposalId. */
    List<EvolutionValidationAttempt> findByProposalIdInOrderByProposalIdAscAttemptNumberAsc(Collection<UUID> proposalIds);

    long countByProposalId(UUID proposalId);
}
