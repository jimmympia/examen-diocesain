
-- ============================================================
-- MIGRATION 0011 : FINALISATION DES PUBLICATIONS
-- Projet : Examens Diocesains
-- ============================================================

PRAGMA foreign_keys = ON;

-- 1. Remplacer temporairement le déclencheur qui interdit
-- toute modification des publications historiques.
DROP TRIGGER IF EXISTS trg_publication_history_no_update;

-- 2. Ajouter le statut de finalisation.
ALTER TABLE result_publication_history
ADD COLUMN is_finalized INTEGER NOT NULL DEFAULT 0
CHECK (is_finalized IN (0, 1));

-- 3. Les anciennes publications sont déjà définitives.
UPDATE result_publication_history
SET is_finalized = 1;

-- 4. Autoriser uniquement la finalisation d'une publication.
-- Toutes les autres données historiques restent immuables.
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
BEGIN
    SELECT RAISE(
        ABORT,
        'Une publication historique est immuable, sauf pour sa finalisation.'
    );
END;

-- 5. Interdire les instantanés supplémentaires après finalisation.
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
        'Cette publication est finalisée.'
    );
END;

-- ============================================================
-- FIN DE LA MIGRATION 0011
-- ============================================================
