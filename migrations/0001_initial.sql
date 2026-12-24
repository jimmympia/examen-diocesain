PRAGMA foreign_keys = ON;

-- ============================================================
-- SESSIONS ACADÉMIQUES
-- ============================================================

CREATE TABLE academic_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    is_active INTEGER NOT NULL DEFAULT 0
        CHECK (is_active IN (0,1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO academic_sessions (name, is_active)
VALUES ('2026-2027', 1);

-- Garantir une seule session académique active
CREATE UNIQUE INDEX idx_academic_sessions_single_active
ON academic_sessions(is_active)
WHERE is_active = 1;


-- ============================================================
-- TYPES D'EXAMENS
-- ============================================================

CREATE TABLE exams (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL UNIQUE
);

INSERT INTO exams (code, name) VALUES
('BEPC', 'BEPC'),
('PROBATOIRE', 'PROBATOIRE'),
('BACCALAUREAT', 'BACCALAUREAT');


-- ============================================================
-- CLASSES ET SÉRIES
-- ============================================================

CREATE TABLE school_classes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    exam_id INTEGER NOT NULL,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    series TEXT,

    FOREIGN KEY (exam_id) REFERENCES exams(id),

    UNIQUE (exam_id, id)
);

INSERT INTO school_classes (exam_id, code, name, series)
SELECT id, '3eALL', '3e ALL', 'ALL'
FROM exams WHERE code = 'BEPC';

INSERT INTO school_classes (exam_id, code, name, series)
SELECT id, '3eESP', '3e ESP', 'ESP'
FROM exams WHERE code = 'BEPC';

INSERT INTO school_classes (exam_id, code, name, series)
SELECT id, '1ereALL', '1ère ALL', 'ALL'
FROM exams WHERE code = 'PROBATOIRE';

INSERT INTO school_classes (exam_id, code, name, series)
SELECT id, '1ereESP', '1ère ESP', 'A4'
FROM exams WHERE code = 'PROBATOIRE';

INSERT INTO school_classes (exam_id, code, name, series)
SELECT id, '1ereC', '1ère C', 'C'
FROM exams WHERE code = 'PROBATOIRE';

INSERT INTO school_classes (exam_id, code, name, series)
SELECT id, '1ereD', '1ère D', 'D'
FROM exams WHERE code = 'PROBATOIRE';

INSERT INTO school_classes (exam_id, code, name, series)
SELECT id, 'TleALL', 'Tle ALL', 'ALL'
FROM exams WHERE code = 'BACCALAUREAT';

INSERT INTO school_classes (exam_id, code, name, series)
SELECT id, 'TleESP', 'Tle ESP', 'A4'
FROM exams WHERE code = 'BACCALAUREAT';

INSERT INTO school_classes (exam_id, code, name, series)
SELECT id, 'TleC', 'Tle C', 'C'
FROM exams WHERE code = 'BACCALAUREAT';

INSERT INTO school_classes (exam_id, code, name, series)
SELECT id, 'TleD', 'Tle D', 'D'
FROM exams WHERE code = 'BACCALAUREAT';


-- ============================================================
-- COMPTES ADMINISTRATEURS ET ENSEIGNANTS
-- ============================================================

CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    full_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    role TEXT NOT NULL
        CHECK (role IN ('admin', 'teacher')),
    is_active INTEGER NOT NULL DEFAULT 1
        CHECK (is_active IN (0,1)),
    must_change_password INTEGER NOT NULL DEFAULT 1
        CHECK (must_change_password IN (0,1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Garantir un seul administrateur dans toute la base
CREATE UNIQUE INDEX idx_users_single_admin
ON users(role)
WHERE role = 'admin';


-- ============================================================
-- MATIÈRES
-- ============================================================

CREATE TABLE subjects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    is_active INTEGER NOT NULL DEFAULT 1
        CHECK (is_active IN (0,1))
);


-- ============================================================
-- ATTRIBUTIONS DES ENSEIGNANTS
-- ============================================================

CREATE TABLE assignments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    exam_id INTEGER NOT NULL,
    class_id INTEGER NOT NULL,
    subject_id INTEGER NOT NULL,
    teacher_id INTEGER NOT NULL,
    coefficient REAL NOT NULL CHECK (coefficient > 0),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (session_id)
        REFERENCES academic_sessions(id),

    FOREIGN KEY (exam_id)
        REFERENCES exams(id),

    FOREIGN KEY (class_id)
        REFERENCES school_classes(id),

    FOREIGN KEY (subject_id)
        REFERENCES subjects(id),

    FOREIGN KEY (teacher_id)
        REFERENCES users(id),

    UNIQUE (session_id, exam_id, class_id, subject_id),

    FOREIGN KEY (exam_id, class_id)
        REFERENCES school_classes(exam_id, id)
);


-- ============================================================
-- CANDIDATS : IDENTITÉ RÉSERVÉE À L'ADMINISTRATION
-- ============================================================

CREATE TABLE candidates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    class_id INTEGER NOT NULL,
    table_number TEXT NOT NULL,
    last_name TEXT NOT NULL,
    first_name TEXT NOT NULL,
    sex TEXT NOT NULL CHECK (sex IN ('M', 'F')),
    is_active INTEGER NOT NULL DEFAULT 1
        CHECK (is_active IN (0,1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (session_id)
        REFERENCES academic_sessions(id),

    FOREIGN KEY (class_id)
        REFERENCES school_classes(id),

    UNIQUE (session_id, table_number),
    UNIQUE (session_id, id)
);


-- ============================================================
-- DÉLAIS DE SAISIE PAR SESSION, EXAMEN ET CLASSE
-- ============================================================

CREATE TABLE deadlines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    exam_id INTEGER NOT NULL,
    class_id INTEGER NOT NULL,
    opens_at TEXT NOT NULL,
    closes_at TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1
        CHECK (is_active IN (0,1)),
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (session_id)
        REFERENCES academic_sessions(id),

    FOREIGN KEY (exam_id)
        REFERENCES exams(id),

    FOREIGN KEY (class_id)
        REFERENCES school_classes(id),

    UNIQUE (session_id, exam_id, class_id),

    CHECK (closes_at > opens_at),

    FOREIGN KEY (exam_id, class_id)
        REFERENCES school_classes(exam_id, id)
);


-- ============================================================
-- PROLONGATIONS CIBLÉES
-- ============================================================

CREATE TABLE deadline_extensions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    assignment_id INTEGER NOT NULL,
    new_closing_at TEXT NOT NULL,
    reason TEXT NOT NULL,
    granted_by INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (assignment_id)
        REFERENCES assignments(id),

    FOREIGN KEY (granted_by)
        REFERENCES users(id)
);


-- ============================================================
-- NOTES : UNE NOTE VALIDÉE EST VERROUILLÉE
-- ============================================================

CREATE TABLE marks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    assignment_id INTEGER NOT NULL,
    candidate_id INTEGER NOT NULL,
    score REAL NOT NULL
        CHECK (score >= 0 AND score <= 20),
    entered_by INTEGER NOT NULL,
    is_locked INTEGER NOT NULL DEFAULT 1
        CHECK (is_locked IN (0,1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (assignment_id)
        REFERENCES assignments(id),

    FOREIGN KEY (candidate_id)
        REFERENCES candidates(id),

    FOREIGN KEY (entered_by)
        REFERENCES users(id),

    UNIQUE (assignment_id, candidate_id)
);


-- ============================================================
-- DEMANDES MOTIVÉES DE CORRECTION DE NOTES
-- ============================================================

CREATE TABLE mark_correction_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mark_id INTEGER NOT NULL,
    requested_by INTEGER NOT NULL,
    proposed_score REAL NOT NULL CHECK (
        proposed_score >= 0 AND proposed_score <= 20
    ),
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected')),
    reviewed_by INTEGER,
    reviewed_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (mark_id)
        REFERENCES marks(id),

    FOREIGN KEY (requested_by)
        REFERENCES users(id),

    FOREIGN KEY (reviewed_by)
        REFERENCES users(id)
);


-- ============================================================
-- PUBLICATION DES RÉSULTATS
-- ============================================================

CREATE TABLE result_publications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    exam_id INTEGER NOT NULL,
    class_id INTEGER NOT NULL,
    published_by INTEGER NOT NULL,
    published_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (session_id)
        REFERENCES academic_sessions(id),

    FOREIGN KEY (exam_id)
        REFERENCES exams(id),

    FOREIGN KEY (class_id)
        REFERENCES school_classes(id),

    FOREIGN KEY (published_by)
        REFERENCES users(id),

    UNIQUE (session_id, exam_id, class_id),

    FOREIGN KEY (exam_id, class_id)
        REFERENCES school_classes(exam_id, id)
);


-- ============================================================
-- JOURNAL DE TRAÇABILITÉ
-- ============================================================

CREATE TABLE audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    action TEXT NOT NULL,
    entity_type TEXT,
    entity_id INTEGER,
    details TEXT,
    ip_address TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (user_id)
        REFERENCES users(id)
);


-- ============================================================
-- INDEX DE PERFORMANCE
-- ============================================================

CREATE INDEX idx_candidates_session_class
ON candidates(session_id, class_id);

CREATE INDEX idx_assignments_teacher
ON assignments(teacher_id, session_id);

CREATE INDEX idx_marks_candidate
ON marks(candidate_id);

CREATE INDEX idx_audit_created
ON audit_logs(created_at);
