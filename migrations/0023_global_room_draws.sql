
PRAGMA foreign_keys = ON;

-- ============================================================
-- MIGRATION 0023 : AUTORISER LES TIRAGES GLOBAUX
-- Tous les examens et toutes les classes en une opération
-- ============================================================

-- 0 = tirage limité à un examen (ancien fonctionnement)
-- 1 = tirage global (tous les examens)

ALTER TABLE room_draws
ADD COLUMN is_global INTEGER NOT NULL DEFAULT 0
CHECK (is_global IN (0, 1));

-- ============================================================
-- 1. MODIFIER LE CONTRÔLE DES CANDIDATS À L'INSERTION
-- ============================================================

DROP TRIGGER IF EXISTS trg_room_assignment_validate_insert;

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
            WHERE d.id = NEW.draw_id
              AND d.status = 'draft'
              AND c.is_active = 1
              AND (
                  d.is_global = 1
                  OR sc.exam_id = d.exam_id
              )
        )
        THEN RAISE(
            ABORT,
            'Candidat incompatible avec ce tirage.'
        )
    END;
END;

-- ============================================================
-- 2. MODIFIER LE CONTRÔLE DES CANDIDATS À LA MODIFICATION
-- ============================================================

DROP TRIGGER IF EXISTS trg_room_assignment_validate_update;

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
            WHERE d.id = NEW.draw_id
              AND d.status = 'draft'
              AND c.is_active = 1
              AND (
                  d.is_global = 1
                  OR sc.exam_id = d.exam_id
              )
        )
        THEN RAISE(
            ABORT,
            'Modification interdite pour ce tirage.'
        );
    END;
END;
