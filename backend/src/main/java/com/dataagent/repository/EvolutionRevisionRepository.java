package com.dataagent.repository;

import com.dataagent.domain.EvolutionRevision;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.Collection;

public interface EvolutionRevisionRepository extends JpaRepository<EvolutionRevision, UUID> {

    List<EvolutionRevision> findByProposalIdOrderByRevisionNumberAsc(UUID proposalId);

    /** Batch history load; callers group by proposalId to avoid one query per proposal. */
    List<EvolutionRevision> findByProposalIdInOrderByProposalIdAscRevisionNumberAsc(Collection<UUID> proposalIds);

    Optional<EvolutionRevision> findFirstByProposalIdOrderByRevisionNumberDesc(UUID proposalId);
}
