
-- ============================================================
-- MIGRATION 0019 : AUDIT AUTOMATIQUE DES CORRECTIONS
-- Projet : Examens Diocésains
-- ============================================================

PRAGMA foreign_keys = ON;

-- ------------------------------------------------------------
-- 1. AUDIT DE LA CREATION D'UNE DEMANDE DE CORRECTION
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_correction_request_audit_insert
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
    'CORRECTION_REQUESTED',
    'mark_correction_request',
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
-- 2. AUDIT DE L'APPROBATION OU DU REJET
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_correction_request_audit_review
AFTER UPDATE OF status ON mark_correction_requests
WHEN
  OLD.status = 'pending'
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
        THEN 'CORRECTION_APPROVED'
      WHEN NEW.status = 'rejected'
        THEN 'CORRECTION_REJECTED'
    END,
    'mark_correction_request',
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
