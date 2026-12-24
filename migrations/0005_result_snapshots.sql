
-- ============================================================
-- MIGRATION 0005 : INSTANTANES ET HISTORIQUE DES PUBLICATIONS
-- Projet : Examens Diocesains
-- ============================================================

PRAGMA foreign_keys = ON;

-- ------------------------------------------------------------
-- 1. Historique de toutes les publications officielles
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS result_publication_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    exam_id INTEGER NOT NULL,
    class_id INTEGER NOT NULL,
    publication_number INTEGER NOT NULL,
    published_by INTEGER NOT NULL,
    reason TEXT NOT NULL,
    total_candidates INTEGER NOT NULL DEFAULT 0,
    classified INTEGER NOT NULL DEFAULT 0,
    not_classified INTEGER NOT NULL DEFAULT 0,
    admitted INTEGER NOT NULL DEFAULT 0,
    failed INTEGER NOT NULL DEFAULT 0,
    total_subjects INTEGER NOT NULL DEFAULT 0,
    total_coefficient REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (session_id)
        REFERENCES academic_sessions(id),

    FOREIGN KEY (exam_id)
        REFERENCES exams(id),

    FOREIGN KEY (class_id)
        REFERENCES school_classes(id),

    FOREIGN KEY (published_by)
        REFERENCES users(id),

    UNIQUE (session_id, exam_id, class_id, publication_number),

    CHECK (publication_number > 0),
    CHECK (length(trim(reason)) >= 3),

    CHECK (total_candidates >= 0),
    CHECK (classified >= 0),
    CHECK (not_classified >= 0),
    CHECK (admitted >= 0),
    CHECK (failed >= 0),

    CHECK (classified + not_classified = total_candidates),
    CHECK (admitted + failed = classified),

    CHECK (total_subjects >= 0),
    CHECK (total_coefficient >= 0)
);

-- ------------------------------------------------------------
-- 2. Résultats figés de chaque publication
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS result_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    publication_id INTEGER NOT NULL,
    candidate_id INTEGER NOT NULL,
    table_number TEXT NOT NULL,
    last_name TEXT NOT NULL,
    first_name TEXT NOT NULL,
    sex TEXT NOT NULL,
    average REAL,
    decision TEXT NOT NULL,
    rank INTEGER,
    missing_count INTEGER NOT NULL DEFAULT 0,
    marks_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (publication_id)
        REFERENCES result_publication_history(id),

    FOREIGN KEY (candidate_id)
        REFERENCES candidates(id),

    UNIQUE (publication_id, candidate_id),

    CHECK (average IS NULL OR (average >= 0 AND average <= 20)),
    CHECK (decision IN ('ADMIS', 'ÉCHOUE', 'NON CLASSÉ')),
    CHECK (rank IS NULL OR rank > 0),
    CHECK (missing_count >= 0),

    CHECK (
        (decision = 'NON CLASSÉ' AND average IS NULL AND rank IS NULL)
        OR
        (decision IN ('ADMIS', 'ÉCHOUE') AND average IS NOT NULL AND rank IS NOT NULL)
    )
);

-- ------------------------------------------------------------
-- 3. Accès rapide à l'historique d'une classe
-- ------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_result_history_class
ON result_publication_history(
    session_id,
    exam_id,
    class_id,
    publication_number
);

-- ------------------------------------------------------------
-- 4. Accès rapide aux résultats figés
-- ------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_result_snapshots_publication
ON result_snapshots(publication_id, rank);

-- ------------------------------------------------------------
-- 5. Vérifier que la classe correspond à l'examen publié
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
    SELECT RAISE(ABORT, 'La classe ne correspond pas a cet examen.');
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
    SELECT RAISE(ABORT, 'La classe ne correspond pas a cet examen.');
END;

-- ------------------------------------------------------------
-- 6. Vérifier que le candidat appartient à la publication
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_snapshot_candidate_publication_insert
BEFORE INSERT ON result_snapshots
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM result_publication_history p
    JOIN candidates c
      ON c.id = NEW.candidate_id
     AND c.session_id = p.session_id
     AND c.class_id = p.class_id
    WHERE p.id = NEW.publication_id
)
BEGIN
    SELECT RAISE(ABORT, 'Le candidat ne correspond pas a cette publication.');
END;

CREATE TRIGGER IF NOT EXISTS trg_snapshot_candidate_publication_update
BEFORE UPDATE OF publication_id, candidate_id ON result_snapshots
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM result_publication_history p
    JOIN candidates c
      ON c.id = NEW.candidate_id
     AND c.session_id = p.session_id
     AND c.class_id = p.class_id
    WHERE p.id = NEW.publication_id
)
BEGIN
    SELECT RAISE(ABORT, 'Le candidat ne correspond pas a cette publication.');
END;

-- ============================================================
-- FIN DE LA MIGRATION 0005
-- ============================================================
