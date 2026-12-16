
-- ============================================================
-- MIGRATION 0014 : AUDIT EXACT DES PROLONGATIONS
-- Projet : Examens Diocésains
-- ============================================================

PRAGMA foreign_keys = ON;

-- Lien direct entre une trace d'audit et sa prolongation.
ALTER TABLE audit_logs
ADD COLUMN deadline_extension_id INTEGER
REFERENCES deadline_extensions(id);

-- Une prolongation ne peut avoir qu'une seule trace d'audit.
CREATE UNIQUE INDEX IF NOT EXISTS
idx_audit_deadline_extension_unique
ON audit_logs(deadline_extension_id)
WHERE deadline_extension_id IS NOT NULL;

-- Création automatique de l'audit à chaque prolongation.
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
