PRAGMA foreign_keys = ON;

-- ============================================================
-- MIGRATION 0016 : PROTECTION RENFORCÉE DES NOTES
-- Projet : Examens Diocesains
-- ============================================================

-- ------------------------------------------------------------
-- 1. AUTORISATIONS TEMPORAIRES DE CORRECTION
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS mark_correction_authorizations (
    request_id INTEGER PRIMARY KEY,
    mark_id INTEGER NOT NULL,
    reviewer_id INTEGER NOT NULL,
    old_score REAL NOT NULL,
    new_score REAL NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (request_id)
        REFERENCES mark_correction_requests(id),

    FOREIGN KEY (mark_id)
        REFERENCES marks(id),

    FOREIGN KEY (reviewer_id)
        REFERENCES users(id),

    CHECK (old_score >= 0 AND old_score <= 20),
    CHECK (new_score >= 0 AND new_score <= 20),
    CHECK (old_score <> new_score)
);

CREATE INDEX IF NOT EXISTS
idx_mark_authorizations_mark
ON mark_correction_authorizations(mark_id);

-- ------------------------------------------------------------
-- 2. VALIDATION DE L'AUTORISATION À SA CRÉATION
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_mark_authorization_insert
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
-- 3. PROTÉGER LA MODIFICATION DU SCORE
--
--    La note verrouillée ne peut être modifiée que si une
--    autorisation correspond exactement à la correction.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_marks_score_protection
BEFORE UPDATE OF score ON marks
FOR EACH ROW
WHEN NEW.score IS NOT OLD.score
 AND OLD.is_locked = 1
 AND NOT EXISTS (
    SELECT 1
    FROM mark_correction_authorizations a
    JOIN mark_correction_requests r
      ON r.id = a.request_id
    WHERE a.mark_id = OLD.id
      AND a.old_score = OLD.score
      AND a.new_score = NEW.score
      AND r.status = 'pending'
      AND r.mark_id = OLD.id
)
BEGIN
    SELECT RAISE(
        ABORT,
        'Modification interdite : une autorisation officielle de correction est nécessaire.'
    );
END;

-- ------------------------------------------------------------
-- 4. INTERDIRE LE DÉVERROUILLAGE D'UNE NOTE VALIDÉE
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_marks_lock_protection
BEFORE UPDATE OF is_locked ON marks
FOR EACH ROW
WHEN OLD.is_locked = 1
 AND NEW.is_locked <> 1
BEGIN
    SELECT RAISE(
        ABORT,
        'Une note validée ne peut pas être déverrouillée.'
    );
END;

-- ------------------------------------------------------------
-- 5. INTERDIRE LA SUPPRESSION D'UNE NOTE VERROUILLÉE
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_marks_no_delete
BEFORE DELETE ON marks
FOR EACH ROW
WHEN OLD.is_locked = 1
BEGIN
    SELECT RAISE(
        ABORT,
        'Une note validée ne peut pas être supprimée.'
    );
END;

-- ------------------------------------------------------------
-- 6. IMMUTABILITÉ DES AUTORISATIONS
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_mark_authorization_no_update
BEFORE UPDATE ON mark_correction_authorizations
FOR EACH ROW
BEGIN
    SELECT RAISE(
        ABORT,
        'Une autorisation de correction est immuable.'
    );
END;

-- ------------------------------------------------------------
-- 7. INTERDIRE LA SUPPRESSION DIRECTE D'UNE AUTORISATION
--
--    Une autorisation reste liée à sa demande pour conserver
--    la traçabilité de la correction.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_mark_authorization_no_delete
BEFORE DELETE ON mark_correction_authorizations
FOR EACH ROW
BEGIN
    SELECT RAISE(
        ABORT,
        'Une autorisation de correction ne peut pas être supprimée.'
    );
END;

-- ============================================================
-- FIN DE LA MIGRATION 0016
-- ============================================================
