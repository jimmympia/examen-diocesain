
-- ============================================================
-- MIGRATION 0006 : PROTECTION DES PUBLICATIONS ET INTEGRITE
-- Projet : Examens Diocesains
-- ============================================================

PRAGMA foreign_keys = ON;

-- ------------------------------------------------------------
-- 1. Vérifier que l'examen correspond à la classe publiée.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_publication_class_exam_insert
BEFORE INSERT ON result_publication_history
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM school_classes
    WHERE id = NEW.class_id
      AND exam_id = NEW.exam_id
)
BEGIN
    SELECT RAISE(ABORT, 'La classe ne correspond pas à cet examen.');
END;

CREATE TRIGGER IF NOT EXISTS trg_publication_class_exam_update
BEFORE UPDATE OF exam_id, class_id ON result_publication_history
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM school_classes
    WHERE id = NEW.class_id
      AND exam_id = NEW.exam_id
)
BEGIN
    SELECT RAISE(ABORT, 'La classe ne correspond pas à cet examen.');
END;

-- ------------------------------------------------------------
-- 2. Vérifier la cohérence du candidat dans l'instantané.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_snapshot_candidate_consistency
BEFORE INSERT ON result_snapshots
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM candidates c
    JOIN result_publication_history p
      ON p.id = NEW.publication_id
    WHERE c.id = NEW.candidate_id
      AND c.session_id = p.session_id
      AND c.class_id = p.class_id
      AND c.table_number = NEW.table_number
      AND c.last_name = NEW.last_name
      AND c.first_name = NEW.first_name
      AND c.sex = NEW.sex
)
BEGIN
    SELECT RAISE(ABORT, 'Le candidat ne correspond pas à la publication.');
END;

CREATE TRIGGER IF NOT EXISTS trg_snapshot_candidate_consistency_update
BEFORE UPDATE OF
    publication_id,
    candidate_id,
    table_number,
    last_name,
    first_name,
    sex
ON result_snapshots
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM candidates c
    JOIN result_publication_history p
      ON p.id = NEW.publication_id
    WHERE c.id = NEW.candidate_id
      AND c.session_id = p.session_id
      AND c.class_id = p.class_id
      AND c.table_number = NEW.table_number
      AND c.last_name = NEW.last_name
      AND c.first_name = NEW.first_name
      AND c.sex = NEW.sex
)
BEGIN
    SELECT RAISE(ABORT, 'Le candidat ne correspond pas à la publication.');
END;

-- ------------------------------------------------------------
-- 3. Interdire la modification des publications historiques.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_publication_history_no_update
BEFORE UPDATE ON result_publication_history
FOR EACH ROW
BEGIN
    SELECT RAISE(ABORT, 'Une publication historique est immuable.');
END;

CREATE TRIGGER IF NOT EXISTS trg_publication_history_no_delete
BEFORE DELETE ON result_publication_history
FOR EACH ROW
BEGIN
    SELECT RAISE(ABORT, 'Une publication historique ne peut pas être supprimée.');
END;

-- ------------------------------------------------------------
-- 4. Interdire la modification des instantanés de résultats.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_result_snapshot_no_update
BEFORE UPDATE ON result_snapshots
FOR EACH ROW
BEGIN
    SELECT RAISE(ABORT, 'Un résultat publié est immuable.');
END;

CREATE TRIGGER IF NOT EXISTS trg_result_snapshot_no_delete
BEFORE DELETE ON result_snapshots
FOR EACH ROW
BEGIN
    SELECT RAISE(ABORT, 'Un résultat publié ne peut pas être supprimé.');
END;

-- ------------------------------------------------------------
-- 5. Protéger l'identité et l'affectation historique du candidat.
-- Les changements restent possibles tant qu'aucune note ni
-- publication ne concerne le candidat.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_candidate_identity_protection
BEFORE UPDATE OF
    session_id,
    class_id,
    table_number,
    last_name,
    first_name,
    sex
ON candidates
FOR EACH ROW
WHEN (
    OLD.session_id IS NOT NEW.session_id
    OR OLD.class_id IS NOT NEW.class_id
    OR OLD.table_number IS NOT NEW.table_number
    OR OLD.last_name IS NOT NEW.last_name
    OR OLD.first_name IS NOT NEW.first_name
    OR OLD.sex IS NOT NEW.sex
)
AND (
    EXISTS (
        SELECT 1
        FROM marks m
        WHERE m.candidate_id = OLD.id
    )
    OR EXISTS (
        SELECT 1
        FROM result_snapshots rs
        WHERE rs.candidate_id = OLD.id
    )
)
BEGIN
    SELECT RAISE(ABORT, 'Identité ou affectation protégée : ce candidat possède déjà des notes ou des résultats publiés.');
END;

-- ------------------------------------------------------------
-- 6. Vérifier les notes proposées lors d'une modification
-- d'une demande de correction.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_correction_score_update
BEFORE UPDATE OF proposed_score ON mark_correction_requests
FOR EACH ROW
WHEN NEW.proposed_score < 0
  OR NEW.proposed_score > 20
  OR ABS(
      NEW.proposed_score * 100
      - ROUND(NEW.proposed_score * 100)
  ) > 0.000001
BEGIN
    SELECT RAISE(ABORT, 'La note proposée doit être comprise entre 0 et 20 avec deux décimales maximum.');
END;

-- ============================================================
-- FIN DE LA MIGRATION 0006
-- ============================================================
