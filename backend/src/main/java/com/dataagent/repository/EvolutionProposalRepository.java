package com.dataagent.repository;

import com.dataagent.domain.EvolutionProposal;
import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.Collection;

public interface EvolutionProposalRepository extends JpaRepository<EvolutionProposal, UUID> {

    List<EvolutionProposal> findByTenantIdOrderByCreatedAtDesc(String tenantId);

    List<EvolutionProposal> findByTenantIdAndStatusOrderByCreatedAtDesc(String tenantId, String status);

    Optional<EvolutionProposal> findFirstByTenantIdAndFingerprintAndStatusOrderByCreatedAtAsc(
            String tenantId, String fingerprint, String status);

    boolean existsByTenantIdAndTargetIdAndStatus(String tenantId, UUID targetId, String status);

    boolean existsByTenantIdAndKindAndTargetIdAndStatusIn(
            String tenantId, String kind, UUID targetId, Collection<String> statuses);

    List<EvolutionProposal> findByTenantIdAndKindAndTargetIdAndStatusInOrderByDecidedAtDesc(
            String tenantId, String kind, UUID targetId, Collection<String> statuses);

    @Query("""
            select p from EvolutionProposal p
            where p.tenantId = :tenant
              and (:status is null or p.status = :status)
              and (:kind is null or p.kind = :kind)
              and (:q is null
                   or lower(p.title) like lower(concat('%', :q, '%'))
                   or lower(coalesce(p.rationale, '')) like lower(concat('%', :q, '%'))
                   or lower(coalesce(p.evidenceJson, '')) like lower(concat('%', :q, '%')))
            """)
    Page<EvolutionProposal> search(@Param("tenant") String tenantId,
                                   @Param("status") String status,
                                   @Param("kind") String kind,
                                   @Param("q") String q,
                                   Pageable pageable);

    @Query("select p.status, count(p) from EvolutionProposal p where p.tenantId = :tenant group by p.status")
    List<Object[]> countByStatus(@Param("tenant") String tenantId);

    @Query("select p.kind, count(p) from EvolutionProposal p where p.tenantId = :tenant group by p.kind")
    List<Object[]> countByKind(@Param("tenant") String tenantId);

    @Query("select p.validationStatus, count(p) from EvolutionProposal p where p.tenantId = :tenant group by p.validationStatus")
    List<Object[]> countByValidationStatus(@Param("tenant") String tenantId);

    /** Lightweight bindings for only those rows whose stored preflight succeeded. */
    @Query("""
            select p.id, p.targetId, p.validatedSqlHash, p.validatedTargetHash
            from EvolutionProposal p
            where p.tenantId = :tenant and p.validationStatus = 'PASSED'
            """)
    List<Object[]> findPassedValidationBindings(@Param("tenant") String tenantId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select p from EvolutionProposal p where p.id = :id")
    Optional<EvolutionProposal> findForUpdate(@Param("id") UUID id);
}
