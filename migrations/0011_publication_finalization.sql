
-- ============================================================
-- MIGRATION 0011 : FINALISATION DES PUBLICATIONS
-- Projet : Examens Diocesains
-- ============================================================

PRAGMA foreign_keys = ON;

-- 1. Ajouter le statut de finalisation.
ALTER TABLE result_publication_history
ADD COLUMN is_finalized INTEGER NOT NULL DEFAULT 0
CHECK (is_finalized IN (0, 1));

-- 2. Les anciennes publications sont déjà considérées
-- comme définitives.
UPDATE result_publication_history
SET is_finalized = 1;

-- 3. Empêcher l'ajout de résultats dans une publication
-- déjà finalisée.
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
        'Cette publication est finalisée. Aucun résultat supplémentaire ne peut être ajouté.'
    );
END;

-- 4. Autoriser uniquement le passage de 0 à 1.
CREATE TRIGGER IF NOT EXISTS trg_publication_finalize_once
BEFORE UPDATE OF is_finalized ON result_publication_history
FOR EACH ROW
WHEN OLD.is_finalized <> 0
  OR NEW.is_finalized <> 1
BEGIN
    SELECT RAISE(
        ABORT,
        'Une publication ne peut être finalisée qu'une seule fois.'
    );
END;

-- ============================================================
-- FIN DE LA MIGRATION 0011
-- ============================================================
