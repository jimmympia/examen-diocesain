PRAGMA foreign_keys = ON;

-- ============================================================
-- MIGRATION 0015
-- HISTORIQUE AUTOMATIQUE ET AUDIT DES DELAIS
-- ============================================================

-- ------------------------------------------------------------
-- 1. Métadonnées de création et de modification des échéances.
-- ------------------------------------------------------------

ALTER TABLE deadlines
ADD COLUMN change_reason TEXT;

ALTER TABLE deadlines
ADD COLUMN changed_by INTEGER REFERENCES users(id);

ALTER TABLE deadlines
ADD COLUMN change_ip_address TEXT;

-- ============================================================
-- 2. HISTORIQUE AUTOMATIQUE À LA CRÉATION
-- ============================================================

CREATE TRIGGER IF NOT EXISTS trg_deadline_history_insert
AFTER INSERT ON deadlines
FOR EACH ROW
BEGIN

    INSERT INTO deadline_history (
        deadline_id,
        session_id,
        exam_id,
        class_id,
        old_opens_at,
        old_closes_at,
        new_opens_at,
        new_closes_at,
        reason,
        changed_by
    )
    VALUES (
        NEW.id,
        NEW.session_id,
        NEW.exam_id,
        NEW.class_id,
        NULL,
        NULL,
        NEW.opens_at,
        NEW.closes_at,
        NEW.change_reason,
        NEW.changed_by
    );

    INSERT INTO audit_logs (
        user_id,
        action,
        entity_type,
        entity_id,
        details,
        ip_address
    )
    VALUES (
        NEW.changed_by,
        'DEADLINE_CREATED',
        'deadline',
        NEW.id,
        json_object(
            'oldOpensAt', NULL,
            'oldClosesAt', NULL,
            'newOpensAt', NEW.opens_at,
            'newClosesAt', NEW.closes_at,
            'isActive', NEW.is_active,
            'reason', NEW.change_reason
        ),
        NEW.change_ip_address
    );

END;

-- ============================================================
-- 3. HISTORIQUE AUTOMATIQUE À LA MODIFICATION
-- ============================================================

CREATE TRIGGER IF NOT EXISTS trg_deadline_history_update
AFTER UPDATE OF opens_at, closes_at, is_active ON deadlines
FOR EACH ROW
WHEN
    OLD.opens_at IS NOT NEW.opens_at
    OR OLD.closes_at IS NOT NEW.closes_at
    OR OLD.is_active IS NOT NEW.is_active
BEGIN

    INSERT INTO deadline_history (
        deadline_id,
        session_id,
        exam_id,
        class_id,
        old_opens_at,
        old_closes_at,
        new_opens_at,
        new_closes_at,
        reason,
        changed_by
    )
    VALUES (
        NEW.id,
        NEW.session_id,
        NEW.exam_id,
        NEW.class_id,
        OLD.opens_at,
        OLD.closes_at,
        NEW.opens_at,
        NEW.closes_at,
        NEW.change_reason,
        NEW.changed_by
    );

    INSERT INTO audit_logs (
        user_id,
        action,
        entity_type,
        entity_id,
        details,
        ip_address
    )
    VALUES (
        NEW.changed_by,
        'DEADLINE_UPDATED',
        'deadline',
        NEW.id,
        json_object(
            'oldOpensAt', OLD.opens_at,
            'oldClosesAt', OLD.closes_at,
            'newOpensAt', NEW.opens_at,
            'newClosesAt', NEW.closes_at,
            'oldIsActive', OLD.is_active,
            'newIsActive', NEW.is_active,
            'reason', NEW.change_reason
        ),
        NEW.change_ip_address
    );

END;

-- ============================================================
-- FIN DE LA MIGRATION 0015
-- ============================================================
