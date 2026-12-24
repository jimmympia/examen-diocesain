-- ============================================================
-- MIGRATION 0011 : FINALISATION DES PUBLICATIONS
-- Projet : Examens Diocesains
-- ============================================================

PRAGMA foreign_keys = ON;

-- ------------------------------------------------------------
-- 1. Retirer temporairement le déclencheur d'immutabilité
--    afin d'ajouter le mécanisme de finalisation.
-- ------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_publication_history_no_update;

-- ------------------------------------------------------------
-- 2. Ajouter le statut de finalisation.
--    0 = publication provisoire
--    1 = publication définitive
-- ------------------------------------------------------------

ALTER TABLE result_publication_history
ADD COLUMN is_finalized INTEGER NOT NULL DEFAULT 0
CHECK (is_finalized IN (0, 1));

-- ------------------------------------------------------------
-- 3. Les publications déjà présentes sont définitives.
-- ------------------------------------------------------------

UPDATE result_publication_history
SET is_finalized = 1;

-- ------------------------------------------------------------
-- 4. Protéger l'historique des publications.
--
--    Seule opération autorisée :
--    passer une publication de 0 à 1.
--
--    Toute autre modification est interdite.
-- ------------------------------------------------------------

CREATE TRIGGER trg_publication_history_no_update
BEFORE UPDATE ON result_publication_history
FOR EACH ROW
WHEN
    OLD.is_finalized <> 0
    OR NEW.is_finalized <> 1

    OR OLD.id IS NOT NEW.id
    OR OLD.session_id IS NOT NEW.session_id
    OR OLD.exam_id IS NOT NEW.exam_id
    OR OLD.class_id IS NOT NEW.class_id
    OR OLD.publication_number IS NOT NEW.publication_number
    OR OLD.published_by IS NOT NEW.published_by
    OR OLD.reason IS NOT NEW.reason
    OR OLD.total_candidates IS NOT NEW.total_candidates
    OR OLD.classified IS NOT NEW.classified
    OR OLD.not_classified IS NOT NEW.not_classified
    OR OLD.admitted IS NOT NEW.admitted
    OR OLD.failed IS NOT NEW.failed
    OR OLD.total_subjects IS NOT NEW.total_subjects
    OR OLD.total_coefficient IS NOT NEW.total_coefficient
    OR OLD.created_at IS NOT NEW.created_at

    -- Vérifier que tous les candidats prévus
    -- possèdent bien un instantané dans cette publication.
    OR (
        SELECT COUNT(*)
        FROM result_snapshots
        WHERE publication_id = OLD.id
    ) <> OLD.total_candidates

BEGIN
    SELECT RAISE(
        ABORT,
        'Publication invalide ou incomplète : finalisation refusée.'
    );
END;

-- ------------------------------------------------------------
-- 5. Interdire l'ajout d'instantanés après finalisation.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_snapshot_no_insert_after_finalization
BEFORE INSERT ON result_snapshots
FOR EACH ROW
WHEN EXISTS (
    SELECT 1
    FROM result_publication_history
    WHERE id = NEW.publication_id
      AND is_finalized = 1
)
BEGIN
    SELECT RAISE(
        ABORT,
        'Cette publication est finalisée : ajout d''instantané interdit.'
    );
END;

-- ============================================================
-- FIN DE LA MIGRATION 0011
-- ============================================================
