
PRAGMA foreign_keys = ON;

-- ============================================================
-- MIGRATION 0010 : AUDIT DES DEMANDES DE CORRECTION
-- Projet : Examens Diocesains
-- ============================================================

-- ------------------------------------------------------------
-- 1. Ajouter le motif obligatoire lors du rejet.
-- ------------------------------------------------------------

ALTER TABLE mark_correction_requests
ADD COLUMN rejection_reason TEXT;

-- ------------------------------------------------------------
-- 2. Adresses IP de la demande et de son traitement.
-- ------------------------------------------------------------

ALTER TABLE mark_correction_requests
ADD COLUMN request_ip_address TEXT;

ALTER TABLE mark_correction_requests
ADD COLUMN review_ip_address TEXT;

-- ============================================================
-- 3. VALIDATION DE L'ADRESSE IP À LA CRÉATION
-- ============================================================

CREATE TRIGGER IF NOT EXISTS trg_correction_request_ip_insert
BEFORE INSERT ON mark_correction_requests
FOR EACH ROW
WHEN NEW.request_ip_address IS NULL
  OR length(trim(NEW.request_ip_address)) = 0
  OR length(trim(NEW.request_ip_address)) > 100
BEGIN
    SELECT RAISE(ABORT, 'Adresse IP de la demande invalide.');
END;

-- ------------------------------------------------------------
-- L'adresse IP initiale ne peut plus être modifiée.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_correction_request_ip_immutable
BEFORE UPDATE OF request_ip_address ON mark_correction_requests
FOR EACH ROW
WHEN NEW.request_ip_address IS NOT OLD.request_ip_address
BEGIN
    SELECT RAISE(ABORT, 'Adresse IP de la demande immuable.');
END;

-- ============================================================
-- 4. VALIDATION DE L'ADRESSE IP LORS DU TRAITEMENT
-- ============================================================

CREATE TRIGGER IF NOT EXISTS trg_correction_review_ip_guard
BEFORE UPDATE OF review_ip_address ON mark_correction_requests
FOR EACH ROW
WHEN NOT (
    OLD.status = 'pending'
    AND NEW.status IN ('approved', 'rejected')
    AND OLD.review_ip_address IS NULL
    AND NEW.review_ip_address IS NOT NULL
    AND length(trim(NEW.review_ip_address)) BETWEEN 1 AND 100
    AND NEW.reviewed_by IS NOT NULL
    AND NEW.reviewed_at IS NOT NULL
)
BEGIN
    SELECT RAISE(ABORT, 'Adresse IP de traitement invalide.');
END;

-- ============================================================
-- 5. CONTRÔLE GLOBAL DU TRAITEMENT D'UNE DEMANDE
-- ============================================================

CREATE TRIGGER IF NOT EXISTS trg_correction_review_integrity
BEFORE UPDATE OF status ON mark_correction_requests
FOR EACH ROW
WHEN NEW.status IN ('approved', 'rejected')
 AND (
     OLD.status <> 'pending'
     OR NEW.reviewed_by IS NULL
     OR NEW.reviewed_at IS NULL
     OR NEW.review_ip_address IS NULL
     OR length(trim(NEW.review_ip_address)) NOT BETWEEN 1 AND 100
     OR (
         NEW.status = 'rejected'
         AND (
             NEW.rejection_reason IS NULL
             OR length(trim(NEW.rejection_reason)) NOT BETWEEN 5 AND 500
         )
     )
 )
BEGIN
    SELECT RAISE(ABORT, 'Traitement invalide : informations de revue manquantes.');
END;

-- ============================================================
-- 6. VALIDATION DU MOTIF DE REJET
-- ============================================================

CREATE TRIGGER IF NOT EXISTS trg_correction_rejection_reason
BEFORE UPDATE OF rejection_reason ON mark_correction_requests
FOR EACH ROW
WHEN NOT (
    OLD.status = 'pending'
    AND NEW.status = 'rejected'
    AND OLD.rejection_reason IS NULL
    AND NEW.rejection_reason IS NOT NULL
    AND length(trim(NEW.rejection_reason)) BETWEEN 5 AND 500
)
BEGIN
    SELECT RAISE(ABORT, 'Motif de rejet invalide ou obligatoire.');
END;

-- ------------------------------------------------------------
-- Le motif de rejet ne peut plus être modifié.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_correction_rejection_reason_immutable
BEFORE UPDATE OF rejection_reason ON mark_correction_requests
FOR EACH ROW
WHEN OLD.rejection_reason IS NOT NULL
  AND NEW.rejection_reason IS NOT OLD.rejection_reason
BEGIN
    SELECT RAISE(ABORT, 'Le motif de rejet est immuable.');
END;

-- ============================================================
-- 7. AUDIT : DEMANDE DE CORRECTION
-- ============================================================

CREATE TRIGGER IF NOT EXISTS trg_correction_audit_insert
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
            'mark_id', NEW.mark_id,
            'old_score', NEW.old_score,
            'proposed_score', NEW.proposed_score,
            'reason', NEW.reason
        ),
        NEW.request_ip_address,
        NEW.created_at
    );
END;

-- ============================================================
-- 8. AUDIT : CORRECTION APPROUVÉE
-- ============================================================

CREATE TRIGGER IF NOT EXISTS trg_correction_audit_approved
AFTER UPDATE OF status ON mark_correction_requests
FOR EACH ROW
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
    VALUES (
        NEW.reviewed_by,
        'MARK_CORRECTION_APPROVED',
        'correction_request',
        NEW.id,
        json_object(
            'mark_id', NEW.mark_id,
            'old_score', NEW.old_score,
            'new_score', NEW.proposed_score,
            'teacher_id', NEW.requested_by,
            'request_reason', NEW.reason,
            'reviewed_at', NEW.reviewed_at
        ),
        NEW.review_ip_address,
        NEW.reviewed_at
    );
END;

-- ============================================================
-- 9. AUDIT : CORRECTION REJETÉE
-- ============================================================

CREATE TRIGGER IF NOT EXISTS trg_correction_audit_rejected
AFTER UPDATE OF status ON mark_correction_requests
FOR EACH ROW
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
    VALUES (
        NEW.reviewed_by,
        'MARK_CORRECTION_REJECTED',
        'correction_request',
        NEW.id,
        json_object(
            'mark_id', NEW.mark_id,
            'old_score', NEW.old_score,
            'proposed_score', NEW.proposed_score,
            'teacher_id', NEW.requested_by,
            'request_reason', NEW.reason,
            'rejection_reason', NEW.rejection_reason,
            'reviewed_at', NEW.reviewed_at
        ),
        NEW.review_ip_address,
        NEW.reviewed_at
    );
END;

-- ============================================================
-- 10. INDEX
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_correction_rejection_reason
ON mark_correction_requests(status, reviewed_at);

-- ============================================================
-- FIN DE LA MIGRATION 0010
-- ============================================================
