
-- ============================================================
-- MIGRATION 0012 : VALIDATION DES INSTANTANES
-- Projet : Examens Diocesains
-- ============================================================

PRAGMA foreign_keys = ON;

CREATE TRIGGER IF NOT EXISTS trg_publication_snapshot_validation
BEFORE UPDATE OF is_finalized ON result_publication_history
FOR EACH ROW
WHEN OLD.is_finalized = 0
 AND NEW.is_finalized = 1
 AND (
    -- Vérifier le nombre total de candidats.
    (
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

    -- Vérifier les non-classés.
    OR (
      SELECT COUNT(*)
      FROM result_snapshots
      WHERE publication_id = NEW.id
        AND decision = 'NON CLASSÉ'
    ) <> NEW.not_classified

    -- Vérifier les admis.
    OR (
      SELECT COUNT(*)
      FROM result_snapshots
      WHERE publication_id = NEW.id
        AND decision = 'ADMIS'
    ) <> NEW.admitted

    -- Vérifier les échoués.
    OR (
      SELECT COUNT(*)
      FROM result_snapshots
      WHERE publication_id = NEW.id
        AND decision = 'ÉCHOUE'
    ) <> NEW.failed

    -- Vérifier les matières de chaque candidat.
    OR EXISTS (
      SELECT 1
      FROM result_snapshots rs
      WHERE rs.publication_id = NEW.id
        AND (
          json_valid(rs.marks_json) <> 1
          OR json_type(rs.marks_json) <> 'array'
          OR json_array_length(rs.marks_json) <> NEW.total_subjects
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
