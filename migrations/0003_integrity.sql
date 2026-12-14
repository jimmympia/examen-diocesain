
-- ============================================================
-- MIGRATION 0003 : INTEGRITE ET PROTECTION DES DONNEES
-- Projet : Examens Diocesains
-- ============================================================

PRAGMA foreign_keys = ON;

-- Une seule session académique active à la fois.
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_academic_session
ON academic_sessions(is_active)
WHERE is_active = 1;

-- Recherche et suivi des corrections.
CREATE INDEX IF NOT EXISTS idx_correction_requests_status
ON mark_correction_requests(status, created_at);

-- Une seule demande de correction en attente par note.
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_pending_correction_per_mark
ON mark_correction_requests(mark_id)
WHERE status = 'pending';

-- Recherche des attributions par classe et matière.
CREATE INDEX IF NOT EXISTS idx_assignments_session_class_subject
ON assignments(session_id, class_id, subject_id);

-- Recherche des délais par session et classe.
CREATE INDEX IF NOT EXISTS idx_deadlines_session_class
ON deadlines(session_id, class_id);

-- Historique spécifique des modifications de délais.
CREATE TABLE IF NOT EXISTS deadline_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    deadline_id INTEGER NOT NULL,
    session_id INTEGER NOT NULL,
    exam_id INTEGER NOT NULL,
    class_id INTEGER NOT NULL,
    old_opens_at TEXT,
    old_closes_at TEXT,
    new_opens_at TEXT NOT NULL,
    new_closes_at TEXT NOT NULL,
    reason TEXT NOT NULL,
    changed_by INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (deadline_id) REFERENCES deadlines(id),
    FOREIGN KEY (session_id) REFERENCES academic_sessions(id),
    FOREIGN KEY (exam_id) REFERENCES exams(id),
    FOREIGN KEY (class_id) REFERENCES school_classes(id),
    FOREIGN KEY (changed_by) REFERENCES users(id),

    CHECK (length(trim(reason)) >= 3),
    CHECK (new_closes_at > new_opens_at)
);

CREATE INDEX IF NOT EXISTS idx_deadline_history_deadline
ON deadline_history(deadline_id, created_at);

-- Vérifier que la classe appartient à l'examen
-- indiqué dans une attribution.
CREATE TRIGGER IF NOT EXISTS trg_assignment_class_exam_insert
BEFORE INSERT ON assignments
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM school_classes
    WHERE id = NEW.class_id
      AND exam_id = NEW.exam_id
)
BEGIN
    SELECT RAISE(ABORT, 'La classe ne correspond pas a cet examen.');
END;

CREATE TRIGGER IF NOT EXISTS trg_assignment_class_exam_update
BEFORE UPDATE OF exam_id, class_id ON assignments
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM school_classes
    WHERE id = NEW.class_id
      AND exam_id = NEW.exam_id
)
BEGIN
    SELECT RAISE(ABORT, 'La classe ne correspond pas a cet examen.');
END;

-- Vérifier que l'enseignant affecté est bien un enseignant.
CREATE TRIGGER IF NOT EXISTS trg_assignment_teacher_insert
BEFORE INSERT ON assignments
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM users
    WHERE id = NEW.teacher_id
      AND role = 'teacher'
)
BEGIN
    SELECT RAISE(ABORT, 'Le compte selectionne n est pas un enseignant.');
END;

CREATE TRIGGER IF NOT EXISTS trg_assignment_teacher_update
BEFORE UPDATE OF teacher_id ON assignments
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM users
    WHERE id = NEW.teacher_id
      AND role = 'teacher'
)
BEGIN
    SELECT RAISE(ABORT, 'Le compte selectionne n est pas un enseignant.');
END;

-- Vérifier la cohérence examen/classe des délais.
CREATE TRIGGER IF NOT EXISTS trg_deadline_class_exam_insert
BEFORE INSERT ON deadlines
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM school_classes
    WHERE id = NEW.class_id
      AND exam_id = NEW.exam_id
)
BEGIN
    SELECT RAISE(ABORT, 'La classe ne correspond pas a cet examen.');
END;

CREATE TRIGGER IF NOT EXISTS trg_deadline_class_exam_update
BEFORE UPDATE OF exam_id, class_id ON deadlines
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM school_classes
    WHERE id = NEW.class_id
      AND exam_id = NEW.exam_id
)
BEGIN
    SELECT RAISE(ABORT, 'La classe ne correspond pas a cet examen.');
END;

-- Vérifier que la session d'un candidat est cohérente
-- avec sa classe.
CREATE TRIGGER IF NOT EXISTS trg_candidate_class_insert
BEFORE INSERT ON candidates
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM school_classes
    WHERE id = NEW.class_id
)
BEGIN
    SELECT RAISE(ABORT, 'Classe de candidat introuvable.');
END;

CREATE TRIGGER IF NOT EXISTS trg_candidate_class_update
BEFORE UPDATE OF session_id, class_id ON candidates
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM school_classes
    WHERE id = NEW.class_id
)
BEGIN
    SELECT RAISE(ABORT, 'Classe de candidat introuvable.');
END;

-- Vérifier qu'une note concerne un candidat de la même
-- session et classe que l'attribution.
CREATE TRIGGER IF NOT EXISTS trg_mark_candidate_assignment_insert
BEFORE INSERT ON marks
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM assignments a
    JOIN candidates c
      ON c.id = NEW.candidate_id
     AND c.session_id = a.session_id
     AND c.class_id = a.class_id
    WHERE a.id = NEW.assignment_id
)
BEGIN
    SELECT RAISE(ABORT, 'Le candidat ne correspond pas a cette attribution.');
END;

CREATE TRIGGER IF NOT EXISTS trg_mark_candidate_assignment_update
BEFORE UPDATE OF assignment_id, candidate_id ON marks
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM assignments a
    JOIN candidates c
      ON c.id = NEW.candidate_id
     AND c.session_id = a.session_id
     AND c.class_id = a.class_id
    WHERE a.id = NEW.assignment_id
)
BEGIN
    SELECT RAISE(ABORT, 'Le candidat ne correspond pas a cette attribution.');
END;

-- Les notes sont limitées à deux décimales.
CREATE TRIGGER IF NOT EXISTS trg_mark_score_precision_insert
BEFORE INSERT ON marks
FOR EACH ROW
WHEN ABS(NEW.score * 100 - ROUND(NEW.score * 100)) > 0.000001
BEGIN
    SELECT RAISE(ABORT, 'La note ne peut pas depasser deux decimales.');
END;

CREATE TRIGGER IF NOT EXISTS trg_mark_score_precision_update
BEFORE UPDATE OF score ON marks
FOR EACH ROW
WHEN ABS(NEW.score * 100 - ROUND(NEW.score * 100)) > 0.000001
BEGIN
    SELECT RAISE(ABORT, 'La note ne peut pas depasser deux decimales.');
END;

-- Une demande de correction doit concerner une note
-- et proposer une note avec deux décimales maximum.
CREATE TRIGGER IF NOT EXISTS trg_correction_score_precision_insert
BEFORE INSERT ON mark_correction_requests
FOR EACH ROW
WHEN ABS(NEW.proposed_score * 100 - ROUND(NEW.proposed_score * 100)) > 0.000001
BEGIN
    SELECT RAISE(ABORT, 'La note proposee ne peut pas depasser deux decimales.');
END;

-- Seul un administrateur peut accorder une prolongation.
CREATE TRIGGER IF NOT EXISTS trg_extension_admin_insert
BEFORE INSERT ON deadline_extensions
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM users
    WHERE id = NEW.granted_by
      AND role = 'admin'
)
BEGIN
    SELECT RAISE(ABORT, 'Seul un administrateur peut accorder une prolongation.');
END;

-- Une demande de correction doit être motivée.
CREATE TRIGGER IF NOT EXISTS trg_correction_reason_insert
BEFORE INSERT ON mark_correction_requests
FOR EACH ROW
WHEN length(trim(NEW.reason)) < 5
BEGIN
    SELECT RAISE(ABORT, 'Le motif de correction est trop court.');
END;

-- Protéger les candidats ayant déjà des notes.
CREATE TRIGGER IF NOT EXISTS trg_prevent_candidate_delete_with_marks
BEFORE DELETE ON candidates
FOR EACH ROW
WHEN EXISTS (
    SELECT 1 FROM marks WHERE candidate_id = OLD.id
)
BEGIN
    SELECT RAISE(ABORT, 'Impossible de supprimer un candidat ayant des notes.');
END;

-- Protéger les attributions ayant déjà des notes.
CREATE TRIGGER IF NOT EXISTS trg_prevent_assignment_delete_with_marks
BEFORE DELETE ON assignments
FOR EACH ROW
WHEN EXISTS (
    SELECT 1 FROM marks WHERE assignment_id = OLD.id
)
BEGIN
    SELECT RAISE(ABORT, 'Impossible de supprimer une attribution ayant des notes.');
END;
