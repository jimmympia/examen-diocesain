PRAGMA foreign_keys = ON;

-- ============================================================
-- MIGRATION 0017 : RENFORCEMENT DE LA PROTECTION DES CORRECTIONS
-- Projet : Examens Diocesains
-- ============================================================

-- ------------------------------------------------------------
-- 1. RECRÉER LE TRIGGER D'AUTORISATION D'INSERTION
-- ------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_mark_authorization_insert;

CREATE TRIGGER trg_mark_authorization_insert
BEFORE INSERT ON mark_correction_authorizations
FOR EACH ROW
WHEN NOT EXISTS (
    SELECT 1
    FROM mark_correction_requests r
    JOIN marks m
      ON m.id = r.mark_id
    JOIN users u
      ON u.id = NEW.reviewer_id
    WHERE r.id = NEW.request_id
      AND r.mark_id = NEW.mark_id
      AND r.status = 'pending'
      AND r.old_score = NEW.old_score
      AND r.proposed_score = NEW.new_score
      AND m.score = NEW.old_score
      AND m.is_locked = 1
      AND u.role = 'admin'
      AND u.is_active = 1
)
BEGIN
    SELECT RAISE(
        ABORT,
        'Autorisation de correction invalide.'
    );
END;

-- ------------------------------------------------------------
-- 2. PROTÉGER LES NOTES VERROUILLÉES
-- ------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_marks_score_protection;

CREATE TRIGGER trg_marks_score_protection
BEFORE UPDATE OF score ON marks
FOR EACH ROW
WHEN OLD.is_locked = 1
 AND NEW.score IS NOT OLD.score
 AND NOT EXISTS (
    SELECT 1
    FROM mark_correction_authorizations a
    JOIN mark_correction_requests r
      ON r.id = a.request_id
    JOIN users u
      ON u.id = a.reviewer_id
    WHERE a.mark_id = OLD.id
      AND a.old_score = OLD.score
      AND a.new_score = NEW.score
      AND r.id = a.request_id
      AND r.mark_id = OLD.id
      AND r.old_score = OLD.score
      AND r.proposed_score = NEW.score
      AND r.status = 'pending'
      AND u.role = 'admin'
      AND u.is_active = 1
)
BEGIN
    SELECT RAISE(
        ABORT,
        'Modification interdite : une correction officielle est nécessaire.'
    );
END;

-- ------------------------------------------------------------
-- 3. PROTÉGER LA VALIDATION DES DEMANDES DE CORRECTION
-- ------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_correction_request_review_protection;

CREATE TRIGGER trg_correction_request_review_protection
BEFORE UPDATE OF status ON mark_correction_requests
FOR EACH ROW
WHEN NEW.status IS NOT OLD.status
BEGIN

    -- Toute décision doit provenir d'un administrateur actif.
    SELECT CASE
        WHEN OLD.status <> 'pending'
        THEN RAISE(
            ABORT,
            'Une demande déjà traitée ne peut pas être modifiée.'
        )

        WHEN NEW.status IS NULL
          OR NEW.status NOT IN ('approved', 'rejected')
        THEN RAISE(
            ABORT,
            'Statut de correction interdit.'
        )

        WHEN NEW.reviewed_by IS NULL
        THEN RAISE(
            ABORT,
            'Administrateur responsable obligatoire.'
        )

        WHEN NOT EXISTS (
            SELECT 1
            FROM users u
            WHERE u.id = NEW.reviewed_by
              AND u.role = 'admin'
              AND u.is_active = 1
        )
        THEN RAISE(
            ABORT,
            'Administrateur inactif ou non autorisé.'
        )
    END;

    -- Une approbation doit correspondre à une note réellement modifiée.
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
            'Approbation impossible : la note ou son autorisation est invalide.'
        )
    END;

    -- Un rejet ne doit jamais être enregistré après une modification
    -- effective de la note.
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
-- 4. REMPLACER L'INTERDICTION ABSOLUE DE SUPPRESSION
--
--    La migration 0016 interdisait toute suppression.
--    Désormais, une autorisation ne peut être supprimée
--    qu'après approbation effective de la correction.
-- ------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_mark_authorization_no_delete;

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
      AND m.score = OLD.new_score
)
BEGIN
    SELECT RAISE(
        ABORT,
        'Autorisation conservée : la correction officielle n''est pas terminée.'
    );
END;

-- ------------------------------------------------------------
-- 5. INTERDIRE LA MODIFICATION DES AUTORISATIONS
-- ------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_mark_authorization_no_update;

CREATE TRIGGER trg_mark_authorization_no_update
BEFORE UPDATE ON mark_correction_authorizations
FOR EACH ROW
BEGIN
    SELECT RAISE(
        ABORT,
        'Une autorisation de correction est immuable.'
    );
END;

-- ============================================================
-- FIN DE LA MIGRATION 0017
-- ============================================================
