
-- ============================================================
-- MIGRATION 0009 : AUDIT AUTOMATIQUE DES NOTES
-- Projet : Examens Diocesains
-- ============================================================

PRAGMA foreign_keys = ON;

-- ------------------------------------------------------------
-- 1. Toute nouvelle note enregistrée génère automatiquement
-- une trace d'audit liée à son identifiant exact.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_marks_audit_insert
AFTER INSERT ON marks
FOR EACH ROW
BEGIN
    INSERT INTO audit_logs (
        user_id,
        action,
        entity_type,
        entity_id,
        details,
        ip_address,
        created_at
    )
    VALUES (
        NEW.entered_by,
        'MARK_ENTERED',
        'mark',
        NEW.id,
        json_object(
            'assignment_id', NEW.assignment_id,
            'candidate_id', NEW.candidate_id,
            'score', NEW.score
        ),
        NULL,
        NEW.created_at
    );
END;

-- ============================================================
-- FIN DE LA MIGRATION 0009
-- ============================================================
