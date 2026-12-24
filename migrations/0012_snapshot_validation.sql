-- ============================================================
-- MIGRATION 0012 : VALIDATION DES INSTANTANES
-- Projet : Examens Diocesains
-- ============================================================

PRAGMA foreign_keys = ON;

-- ------------------------------------------------------------
-- 1. Vérifier les statistiques et les instantanés avant
--    la finalisation définitive d'une publication.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_publication_snapshot_validation
BEFORE UPDATE OF is_finalized ON result_publication_history
FOR EACH ROW
WHEN OLD.is_finalized = 0
 AND NEW.is_finalized = 1
 AND (
    -- Vérifier la cohérence globale des statistiques.
    NEW.classified + NEW.not_classified
        <> NEW.total_candidates

    OR NEW.admitted + NEW.failed
        <> NEW.classified

    -- Vérifier le nombre total de candidats enregistrés.
    OR (
      SELECT COUNT(*)
      FROM result_snapshots
      WHERE publication_id = NEW.id
    ) <> NEW.total_candidates

    -- Vérifier le nombre de candidats classés.
    OR (
      SELECT COUNT(*)
      FROM result_snapshots
      WHERE publication_id = NEW.id
        AND decision IN ('ADMIS', 'ÉCHOUE')
    ) <> NEW.classified

    -- Vérifier le nombre de candidats non classés.
    OR (
      SELECT COUNT(*)
      FROM result_snapshots
      WHERE publication_id = NEW.id
        AND decision = 'NON CLASSÉ'
    ) <> NEW.not_classified

    -- Vérifier le nombre d'admis.
    OR (
      SELECT COUNT(*)
      FROM result_snapshots
      WHERE publication_id = NEW.id
        AND decision = 'ADMIS'
    ) <> NEW.admitted

    -- Vérifier le nombre d'échoués.
    OR (
      SELECT COUNT(*)
      FROM result_snapshots
      WHERE publication_id = NEW.id
        AND decision = 'ÉCHOUE'
    ) <> NEW.failed

    -- Vérifier la présence et la structure JSON
    -- des matières dans chaque instantané.
    OR EXISTS (
      SELECT 1
      FROM result_snapshots rs
      WHERE rs.publication_id = NEW.id
        AND CASE
          WHEN json_valid(rs.marks_json) = 1 THEN
            CASE
              WHEN json_type(rs.marks_json) = 'array'
                THEN json_array_length(rs.marks_json)
                     <> NEW.total_subjects
              ELSE 1
            END
          ELSE 1
        END
    )

    -- Vérifier qu'aucun instantané ne possède
    -- une décision autre que les trois décisions admises.
    OR EXISTS (
      SELECT 1
      FROM result_snapshots rs
      WHERE rs.publication_id = NEW.id
        AND rs.decision NOT IN (
          'ADMIS',
          'ÉCHOUE',
          'NON CLASSÉ'
        )
    )
 )
BEGIN
    SELECT RAISE(
        ABORT,
        'Publication refusée : les instantanés ou les statistiques sont incomplets ou incohérents.'
    );
END;

-- ============================================================
-- FIN DE LA MIGRATION 0012
-- ============================================================
