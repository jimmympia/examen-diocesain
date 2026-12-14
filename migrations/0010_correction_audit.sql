
-- ============================================================
-- MIGRATION 0010 : AUDIT ET PROTECTION DES CORRECTIONS
-- Projet : Examens Diocesains
-- ============================================================

PRAGMA foreign_keys = ON;

-- 1. Conserver le motif du rejet dans la demande elle-même.
ALTER TABLE mark_correction_requests
ADD COLUMN rejection_reason TEXT;

-- 2. Le motif du rejet ne peut être renseigné que lors
--    du rejet d'une demande encore en attente.
CREATE TRIGGER IF NOT EXISTS trg_correction_rejection_reason
BEFORE UPDATE OF rejection_reason
ON mark_correction_requests
WHEN NOT (
    OLD.status = 'pending'
    AND NEW.status = 'rejected'
    AND OLD.rejection_reason IS NULL
    AND NEW.rejection_reason IS NOT NULL
    AND length(trim(NEW.rejection_reason)) BETWEEN 5 AND 500
)
BEGIN
    SELECT RAISE(
        ABORT,
        'Invalid correction rejection reason'
    );
END;

-- 3. Le motif du rejet devient immuable après son
--    enregistrement.
CREATE TRIGGER IF NOT EXISTS trg_correction_rejection_reason_immutable
BEFORE UPDATE OF rejection_reason
ON mark_correction_requests
WHEN OLD.rejection_reason IS NOT NULL
BEGIN
    SELECT RAISE(
        ABORT,
        'Correction rejection reason is immutable'
    );
END;

-- 4. Audit automatique de la création d'une demande.
CREATE TRIGGER IF NOT EXISTS trg_correction_audit_insert
AFTER INSERT ON mark_correction_requests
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
        NEW.requested_by,
        'MARK_CORRECTION_REQUESTED',
        'correction_request',
        NEW.id,
        json_object(
            'mark_id', NEW.mark_id,
            'old_score', NEW.old_score,
            'proposed_score', NEW.proposed_score,
            'reason', NEW.reason
        ),
        NULL,
        NEW.created_at
    );
END;

-- 5. Audit automatique de l'approbation.
CREATE TRIGGER IF NOT EXISTS trg_correction_audit_approved
AFTER UPDATE OF status ON mark_correction_requests
WHEN OLD.status = 'pending'
 AND NEW.status = 'approved'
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
    SELECT
        NEW.reviewed_by,
        'MARK_CORRECTION_APPROVED',
        'correction_request',
        NEW.id,
        json_object(
            'mark_id', NEW.mark_id,
            'old_score', NEW.old_score,
            'new_score', NEW.proposed_score,
            'teacher_id', a.teacher_id,
            'request_reason', NEW.reason,
            'reviewed_at', NEW.reviewed_at
        ),
        NULL,
        NEW.reviewed_at
    FROM marks m
    INNER JOIN assignments a
        ON a.id = m.assignment_id
    WHERE m.id = NEW.mark_id;
END;

-- 6. Audit automatique du rejet.
CREATE TRIGGER IF NOT EXISTS trg_correction_audit_rejected
AFTER UPDATE OF status ON mark_correction_requests
WHEN OLD.status = 'pending'
 AND NEW.status = 'rejected'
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
    SELECT
        NEW.reviewed_by,
        'MARK_CORRECTION_REJECTED',
        'correction_request',
        NEW.id,
        json_object(
            'mark_id', NEW.mark_id,
            'old_score', NEW.old_score,
            'proposed_score', NEW.proposed_score,
            'teacher_id', a.teacher_id,
            'request_reason', NEW.reason,
            'rejection_reason', NEW.rejection_reason,
            'reviewed_at', NEW.reviewed_at
        ),
        NULL,
        NEW.reviewed_at
    FROM marks m
    INNER JOIN assignments a
        ON a.id = m.assignment_id
    WHERE m.id = NEW.mark_id;
END;

-- 7. Index pour consulter rapidement l'historique.
CREATE INDEX IF NOT EXISTS idx_correction_rejection_reason
ON mark_correction_requests(status, reviewed_at);

-- ============================================================
-- FIN MIGRATION 0010
-- ============================================================
