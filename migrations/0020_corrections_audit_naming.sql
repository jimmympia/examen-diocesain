-- ============================================================
-- MIGRATION 0020 : HARMONISATION DES EVENEMENTS D'AUDIT
-- Projet : Examens Diocesains
-- ============================================================

PRAGMA foreign_keys = ON;

-- ------------------------------------------------------------
-- 1. SUPPRIMER LES ANCIENS DÉCLENCHEURS D'AUDIT
-- ------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_correction_audit_insert;
DROP TRIGGER IF EXISTS trg_correction_audit_approved;
DROP TRIGGER IF EXISTS trg_correction_audit_rejected;

DROP TRIGGER IF EXISTS trg_correction_request_audit_insert;
DROP TRIGGER IF EXISTS trg_correction_request_audit_review;

-- ------------------------------------------------------------
-- 2. AUDIT DE CRÉATION D'UNE DEMANDE
-- ------------------------------------------------------------

CREATE TRIGGER trg_correction_request_audit_insert
AFTER INSERT ON mark_correction_requests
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
        NEW.requested_by,
        'MARK_CORRECTION_REQUESTED',
        'correction_request',
        NEW.id,
        json_object(
            'correction_request_id', NEW.id,
            'mark_id', NEW.mark_id,
            'old_score', NEW.old_score,
            'proposed_score', NEW.proposed_score,
            'reason', NEW.reason,
            'status', NEW.status
        ),
        NEW.request_ip_address,
        NEW.created_at
    );
END;

-- ------------------------------------------------------------
-- 3. AUDIT DE L'APPROBATION OU DU REJET
-- ------------------------------------------------------------

CREATE TRIGGER trg_correction_request_audit_review
AFTER UPDATE OF status ON mark_correction_requests
FOR EACH ROW
WHEN OLD.status = 'pending'
 AND NEW.status IN ('approved', 'rejected')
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
        NEW.reviewed_by,
        CASE
            WHEN NEW.status = 'approved'
                THEN 'MARK_CORRECTION_APPROVED'
            WHEN NEW.status = 'rejected'
                THEN 'MARK_CORRECTION_REJECTED'
        END,
        'correction_request',
        NEW.id,
        json_object(
            'correction_request_id', NEW.id,
            'mark_id', NEW.mark_id,
            'requested_by', NEW.requested_by,
            'old_score', NEW.old_score,
            'proposed_score', NEW.proposed_score,
            'status', NEW.status,
            'reason', NEW.reason,
            'rejection_reason', NEW.rejection_reason,
            'reviewed_by', NEW.reviewed_by
        ),
        NEW.review_ip_address,
        COALESCE(NEW.reviewed_at, CURRENT_TIMESTAMP)
    );
END;

-- ============================================================
-- FIN DE LA MIGRATION 0020
-- ============================================================
