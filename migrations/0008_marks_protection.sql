
-- ============================================================
-- MIGRATION 0008 : PROTECTION ET IMMUTABILITE DES NOTES
-- Projet : Examens Diocesains
-- ============================================================

PRAGMA foreign_keys = ON;

-- ------------------------------------------------------------
-- 1. Vérifier la précision des notes lors d'une insertion.
-- Note obligatoire entre 0 et 20, deux décimales maximum.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_marks_score_precision_insert
BEFORE INSERT ON marks
FOR EACH ROW
WHEN NEW.score IS NULL
  OR NEW.score < 0
  OR NEW.score > 20
  OR ABS(
      NEW.score * 100 - ROUND(NEW.score * 100)
  ) > 0.000001
BEGIN
    SELECT RAISE(ABORT, 'La note doit être comprise entre 0 et 20 avec deux décimales maximum.');
END;

-- ------------------------------------------------------------
-- 2. Vérifier la précision des notes lors d'une modification.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_marks_score_precision_update
BEFORE UPDATE OF score ON marks
FOR EACH ROW
WHEN NEW.score IS NULL
  OR NEW.score < 0
  OR NEW.score > 20
  OR ABS(
      NEW.score * 100 - ROUND(NEW.score * 100)
  ) > 0.000001
BEGIN
    SELECT RAISE(ABORT, 'La note doit être comprise entre 0 et 20 avec deux décimales maximum.');
END;

-- ------------------------------------------------------------
-- 3. Interdire toute modification directe d'une note.
-- Seule une correction en attente correspondant exactement
-- à l'ancienne et à la nouvelle note est autorisée.
--
-- Les autres champs de la note restent immuables.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_marks_protect_update
BEFORE UPDATE ON marks
FOR EACH ROW
WHEN NOT (
    OLD.id IS NEW.id
    AND OLD.assignment_id IS NEW.assignment_id
    AND OLD.candidate_id IS NEW.candidate_id
    AND OLD.entered_by IS NEW.entered_by
    AND OLD.is_locked IS NEW.is_locked
    AND OLD.created_at IS NEW.created_at
    AND NEW.updated_at IS NOT OLD.updated_at
    AND NEW.score IS NOT OLD.score
    AND EXISTS (
        SELECT 1
        FROM mark_correction_requests cr
        WHERE cr.mark_id = OLD.id
          AND cr.status = 'pending'
          AND cr.old_score = OLD.score
          AND cr.proposed_score = NEW.score
    )
)
BEGIN
    SELECT RAISE(ABORT, 'Modification interdite : une note enregistrée est protégée. Une correction administrative est nécessaire.');
END;

-- ------------------------------------------------------------
-- 4. Interdire la suppression des notes.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_marks_no_delete
BEFORE DELETE ON marks
FOR EACH ROW
BEGIN
    SELECT RAISE(ABORT, 'Une note enregistrée ne peut pas être supprimée.');
END;

-- ------------------------------------------------------------
-- 5. Garantir que toute note insérée est verrouillée.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_marks_insert_locked
BEFORE INSERT ON marks
FOR EACH ROW
WHEN NEW.is_locked IS NOT 1
BEGIN
    SELECT RAISE(ABORT, 'Toute note enregistrée doit être verrouillée.');
END;

-- ============================================================
-- FIN DE LA MIGRATION 0008
-- ============================================================
