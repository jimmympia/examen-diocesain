-- ============================================================
-- MIGRATION 0013 : AUTORISER LES ADMINISTRATEURS À ENSEIGNER
-- Projet : Examens Diocésains
-- ============================================================

PRAGMA foreign_keys = ON;

-- ------------------------------------------------------------
-- 1. Vérifier le compte enseignant ou administrateur
--    lors de la création d'une attribution.
-- ------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_assignment_teacher_insert;

CREATE TRIGGER trg_assignment_teacher_insert
BEFORE INSERT ON assignments
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM users
    WHERE id = NEW.teacher_id
      AND role IN ('teacher', 'admin')
      AND is_active = 1
)
BEGIN
    SELECT RAISE(
        ABORT,
        'Le compte sélectionné n’est pas un enseignant actif ou un administrateur actif.'
    );
END;

-- ------------------------------------------------------------
-- 2. Vérifier le compte enseignant ou administrateur
--    lors du changement d'attribution.
-- ------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_assignment_teacher_update;

CREATE TRIGGER trg_assignment_teacher_update
BEFORE UPDATE OF teacher_id ON assignments
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM users
    WHERE id = NEW.teacher_id
      AND role IN ('teacher', 'admin')
      AND is_active = 1
)
BEGIN
    SELECT RAISE(
        ABORT,
        'Le compte sélectionné n’est pas un enseignant actif ou un administrateur actif.'
    );
END;

-- ============================================================
-- FIN DE LA MIGRATION 0013
-- ============================================================
