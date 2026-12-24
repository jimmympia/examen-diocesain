-- ============================================================
-- MIGRATION 0014 : AUDIT EXACT DES PROLONGATIONS
-- Projet : Examens Diocesains
-- ============================================================

PRAGMA foreign_keys = ON;

-- ------------------------------------------------------------
-- 1. Ajouter un lien direct entre l'audit et la prolongation.
-- ------------------------------------------------------------

ALTER TABLE audit_logs
ADD COLUMN deadline_extension_id INTEGER
REFERENCES deadline_extensions(id);

-- ------------------------------------------------------------
-- 2. Garantir une seule trace d'audit par prolongation.
-- ------------------------------------------------------------

CREATE UNIQUE INDEX IF NOT EXISTS
idx_audit_deadline_extension_unique
ON audit_logs(deadline_extension_id)
WHERE deadline_extension_id IS NOT NULL;

-- ------------------------------------------------------------
-- 3. Créer automatiquement la trace d'audit à chaque
--    nouvelle prolongation de délai.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS
trg_deadline_extension_audit
AFTER INSERT ON deadline_extensions
FOR EACH ROW
BEGIN
    INSERT INTO audit_logs (
        user_id,
        action,
        entity_type,
        entity_id,
        details,
        ip_address,
        deadline_extension_id
    )
    VALUES (
        NEW.granted_by,
        'DEADLINE_EXTENSION_GRANTED',
        'assignment',
        NEW.assignment_id,
        json_object(
            'extensionId', NEW.id,
            'assignmentId', NEW.assignment_id,
            'newClosingAt', NEW.new_closing_at,
            'reason', NEW.reason
        ),
        NULL,
        NEW.id
    );
END;

-- ============================================================
-- FIN DE LA MIGRATION 0014
-- ============================================================
