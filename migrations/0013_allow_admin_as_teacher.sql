
-- ============================================================
-- MIGRATION 0013 : AUTORISER LES ADMINISTRATEURS À ENSEIGNER
-- Projet : Examens Diocésains
-- ============================================================

PRAGMA foreign_keys = ON;

-- Remplacer le déclencheur de vérification lors d'une insertion.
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
        'Le compte selectionne n est pas un enseignant actif ou un administrateur actif.'
    );
END;

-- Remplacer le déclencheur de vérification lors d'une modification.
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
        'Le compte selectionne n est pas un enseignant actif ou un administrateur actif.'
    );
END;
