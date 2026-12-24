
PRAGMA foreign_keys = ON;

-- ============================================================
-- MIGRATION 0022 : TIRAGES ET RÉPARTITION DES CANDIDATS
-- Projet : Examens Diocésains
-- ============================================================


-- ============================================================
-- 1. TABLE DES TIRAGES
-- ============================================================

CREATE TABLE room_draws (
    id INTEGER PRIMARY KEY AUTOINCREMENT,

    session_id INTEGER NOT NULL,
    exam_id INTEGER NOT NULL,

    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'frozen')),

    created_by INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    frozen_by INTEGER,
    frozen_at TEXT,

    FOREIGN KEY (session_id)
        REFERENCES academic_sessions(id),

    FOREIGN KEY (exam_id)
        REFERENCES exams(id),

    FOREIGN KEY (created_by)
        REFERENCES users(id),

    FOREIGN KEY (frozen_by)
        REFERENCES users(id),

    CHECK (
        (status = 'draft' AND frozen_at IS NULL)
        OR
        (status = 'frozen' AND frozen_at IS NOT NULL)
    )
);

CREATE INDEX idx_room_draws_session_exam
ON room_draws(session_id, exam_id, status);


-- ============================================================
-- 2. PLACEMENT INDIVIDUEL DES CANDIDATS
-- 5 SALLES × 20 BANCS × 2 PLACES = 200 PLACES
-- ============================================================

CREATE TABLE room_assignments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,

    draw_id INTEGER NOT NULL,
    candidate_id INTEGER NOT NULL,

    room_number INTEGER NOT NULL
        CHECK (room_number BETWEEN 1 AND 5),

    bench_number INTEGER NOT NULL
        CHECK (bench_number BETWEEN 1 AND 20),

    seat_number INTEGER NOT NULL
        CHECK (seat_number IN (1, 2)),

    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (draw_id)
        REFERENCES room_draws(id)
        ON DELETE CASCADE,

    FOREIGN KEY (candidate_id)
        REFERENCES candidates(id),

    UNIQUE (draw_id, candidate_id),

    UNIQUE (
        draw_id,
        room_number,
        bench_number,
        seat_number
    )
);

CREATE INDEX idx_room_assignments_draw_room
ON room_assignments(draw_id, room_number, bench_number);

CREATE INDEX idx_room_assignments_candidate
ON room_assignments(candidate_id);


-- ============================================================
-- 3. CONTRÔLER LA SESSION ET L'EXAMEN DU CANDIDAT
-- ============================================================

CREATE TRIGGER trg_room_assignment_validate_insert
BEFORE INSERT ON room_assignments
BEGIN
    SELECT CASE
        WHEN NOT EXISTS (
            SELECT 1
            FROM room_draws d
            JOIN candidates c
                ON c.id = NEW.candidate_id
               AND c.session_id = d.session_id
            JOIN school_classes sc
                ON sc.id = c.class_id
               AND sc.exam_id = d.exam_id
            WHERE d.id = NEW.draw_id
              AND d.status = 'draft'
              AND c.is_active = 1
        )
        THEN RAISE(
            ABORT,
            'Candidat incompatible avec ce tirage.'
        )
    END;
END;


CREATE TRIGGER trg_room_assignment_validate_update
BEFORE UPDATE ON room_assignments
BEGIN
    SELECT CASE
        WHEN NOT EXISTS (
            SELECT 1
            FROM room_draws d
            JOIN candidates c
                ON c.id = NEW.candidate_id
               AND c.session_id = d.session_id
            JOIN school_classes sc
                ON sc.id = c.class_id
               AND sc.exam_id = d.exam_id
            WHERE d.id = NEW.draw_id
              AND d.status = 'draft'
              AND c.is_active = 1
        )
        THEN RAISE(
            ABORT,
            'Modification interdite pour ce tirage.'
        )
    END;
END;


-- ============================================================
-- 4. INTERDIRE LA SUPPRESSION DES PLACEMENTS VALIDÉS
-- ============================================================

CREATE TRIGGER trg_room_assignment_no_delete_frozen
BEFORE DELETE ON room_assignments
WHEN EXISTS (
    SELECT 1
    FROM room_draws
    WHERE id = OLD.draw_id
      AND status = 'frozen'
)
BEGIN
    SELECT RAISE(
        ABORT,
        'Ce plan de salle est déjà validé.'
    );
END;


-- ============================================================
-- 5. INTERDIRE LE DÉVERROUILLAGE D'UN TIRAGE VALIDÉ
-- ============================================================

CREATE TRIGGER trg_room_draw_no_unfreeze
BEFORE UPDATE OF status ON room_draws
WHEN OLD.status = 'frozen'
 AND NEW.status <> 'frozen'
BEGIN
    SELECT RAISE(
        ABORT,
        'Un plan validé ne peut pas être déverrouillé.'
    );
END;


-- ============================================================
-- 6. INTERDIRE TOUTE MODIFICATION D'UN TIRAGE VALIDÉ
-- ============================================================

CREATE TRIGGER trg_room_draw_no_update_frozen
BEFORE UPDATE ON room_draws
WHEN OLD.status = 'frozen'
BEGIN
    SELECT RAISE(
        ABORT,
        'Un plan validé ne peut plus être modifié.'
    );
END;


-- ============================================================
-- 7. INTERDIRE LA SUPPRESSION D'UN TIRAGE VALIDÉ
-- ============================================================

CREATE TRIGGER trg_room_draw_no_delete_frozen
BEFORE DELETE ON room_draws
WHEN OLD.status = 'frozen'
BEGIN
    SELECT RAISE(
        ABORT,
        'Un plan validé ne peut pas être supprimé.'
    );
END;


-- ============================================================
-- 8. EXIGER UN RESPONSABLE ET UNE DATE POUR LA VALIDATION
-- ============================================================

CREATE TRIGGER trg_room_draw_validate_freeze
BEFORE UPDATE OF status ON room_draws
WHEN NEW.status = 'frozen'
 AND (
    NEW.frozen_by IS NULL
    OR NEW.frozen_at IS NULL
 )
BEGIN
    SELECT RAISE(
        ABORT,
        'La validation exige un responsable et une date.'
    );
END;
