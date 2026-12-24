-- ============================================================
-- MIGRATION 0018 : RENFORCEMENT DE LA VALIDATION DES CORRECTIONS
-- Projet : Examens Diocesains
-- ============================================================

PRAGMA foreign_keys = ON;

-- ------------------------------------------------------------
-- 1. PROTECTION DE LA VALIDATION DES DEMANDES DE CORRECTION
-- ------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_correction_request_review_protection;

CREATE TRIGGER trg_correction_request_review_protection
BEFORE UPDATE OF status ON mark_correction_requests
FOR EACH ROW
WHEN NEW.status IS NOT OLD.status
BEGIN

    -- Toute décision doit être prise par un administrateur actif.
    SELECT CASE
        WHEN OLD.status <> 'pending'
          OR NEW.status IS NULL
          OR NEW.status NOT IN ('approved', 'rejected')
          OR NEW.reviewed_by IS NULL
          OR NOT EXISTS (
              SELECT 1
              FROM users u
              WHERE u.id = NEW.reviewed_by
                AND u.role = 'admin'
                AND u.is_active = 1
          )
        THEN RAISE(
            ABORT,
            'Validation réservée à un administrateur actif.'
        )
    END;

    -- Une approbation exige une autorisation exacte
    -- et une note déjà mise à jour.
    SELECT CASE
        WHEN NEW.status = 'approved'
          AND NOT EXISTS (
              SELECT 1
              FROM marks m
              JOIN mark_correction_authorizations a
                ON a.mark_id = m.id
               AND a.request_id = NEW.id
              WHERE m.id = NEW.mark_id
                AND m.score = NEW.proposed_score
                AND m.is_locked = 1
                AND a.old_score = NEW.old_score
                AND a.new_score = NEW.proposed_score
                AND a.reviewer_id = NEW.reviewed_by
          )
        THEN RAISE(
            ABORT,
            'Approbation impossible : autorisation invalide.'
        )
    END;

    -- Un rejet ne doit pas modifier la note.
    SELECT CASE
        WHEN NEW.status = 'rejected'
          AND NOT EXISTS (
              SELECT 1
              FROM marks m
              WHERE m.id = NEW.mark_id
                AND m.score = NEW.old_score
                AND m.is_locked = 1
          )
        THEN RAISE(
            ABORT,
            'Rejet impossible : la note a changé.'
        )
    END;

END;

-- ------------------------------------------------------------
-- 2. PROTECTION DE LA SUPPRESSION DES AUTORISATIONS
-- ------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_mark_authorization_delete_protection;

CREATE TRIGGER trg_mark_authorization_delete_protection
BEFORE DELETE ON mark_correction_authorizations
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM mark_correction_requests r
    JOIN marks m
      ON m.id = r.mark_id
    WHERE r.id = OLD.request_id
      AND r.mark_id = OLD.mark_id
      AND r.status = 'approved'
      AND r.old_score = OLD.old_score
      AND r.proposed_score = OLD.new_score
      AND r.reviewed_by = OLD.reviewer_id
      AND m.score = OLD.new_score
      AND m.is_locked = 1
)
BEGIN
    SELECT RAISE(
        ABORT,
        'Suppression interdite : la correction officielle n''est pas terminée.'
    );
END;

-- ============================================================
-- FIN DE LA MIGRATION 0018
-- ============================================================
