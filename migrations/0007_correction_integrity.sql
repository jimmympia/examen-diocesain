
-- ============================================================
-- MIGRATION 0007 : INTEGRITE DES DEMANDES DE CORRECTION
-- Projet : Examens Diocesains
-- ============================================================

PRAGMA foreign_keys = ON;

-- ------------------------------------------------------------
-- 1. Conserver explicitement l'ancienne note.
-- Les demandes existantes récupèrent leur note actuelle.
-- ------------------------------------------------------------

ALTER TABLE mark_correction_requests
ADD COLUMN old_score REAL;

UPDATE mark_correction_requests
SET old_score = (
    SELECT m.score
    FROM marks m
    WHERE m.id = mark_correction_requests.mark_id
)
WHERE old_score IS NULL;

-- ------------------------------------------------------------
-- 2. Vérifier la validité de l'ancienne note lors d'une
-- modification directe de cette valeur.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_correction_old_score_update
BEFORE UPDATE OF old_score ON mark_correction_requests
FOR EACH ROW
WHEN NEW.old_score IS NULL
  OR NEW.old_score < 0
  OR NEW.old_score > 20
  OR ABS(
      NEW.old_score * 100
      - ROUND(NEW.old_score * 100)
  ) > 0.000001
BEGIN
    SELECT RAISE(ABORT, 'Ancienne note invalide.');
END;

-- ------------------------------------------------------------
-- 3. Empêcher la modification des données essentielles
-- d'une demande après sa création.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_correction_request_immutable
BEFORE UPDATE OF
    mark_id,
    requested_by,
    old_score,
    proposed_score,
    reason
ON mark_correction_requests
FOR EACH ROW
BEGIN
    SELECT RAISE(ABORT, 'Les données initiales de la demande sont immuables.');
END;

-- ------------------------------------------------------------
-- 4. Empêcher la suppression d'une demande de correction.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_correction_request_no_delete
BEFORE DELETE ON mark_correction_requests
FOR EACH ROW
BEGIN
    SELECT RAISE(ABORT, 'Une demande de correction doit être conservée.');
END;

-- ------------------------------------------------------------
-- 5. Vérifier la cohérence d'une approbation.
-- La note doit avoir été modifiée vers la valeur proposée.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_correction_approval_consistency
BEFORE UPDATE OF status ON mark_correction_requests
FOR EACH ROW
WHEN NEW.status = 'approved'
 AND (
     OLD.status <> 'pending'
     OR NEW.reviewed_by IS NULL
     OR NEW.reviewed_at IS NULL
     OR NEW.old_score IS NULL
     OR NOT EXISTS (
         SELECT 1
         FROM marks m
         WHERE m.id = NEW.mark_id
           AND m.score = NEW.proposed_score
           AND m.score <> NEW.old_score
     )
 )
BEGIN
    SELECT RAISE(ABORT, 'Approbation impossible : la note ne correspond pas à la correction proposée.');
END;

-- ------------------------------------------------------------
-- 6. Vérifier la cohérence d'un rejet.
-- La note originale doit rester inchangée.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_correction_rejection_consistency
BEFORE UPDATE OF status ON mark_correction_requests
FOR EACH ROW
WHEN NEW.status = 'rejected'
 AND (
     OLD.status <> 'pending'
     OR NEW.reviewed_by IS NULL
     OR NEW.reviewed_at IS NULL
     OR NEW.old_score IS NULL
     OR NOT EXISTS (
         SELECT 1
         FROM marks m
         WHERE m.id = NEW.mark_id
           AND m.score = NEW.old_score
     )
 )
BEGIN
    SELECT RAISE(ABORT, 'Rejet impossible : la note originale doit rester inchangée.');
END;

-- ------------------------------------------------------------
-- 7. Encadrer les transitions de statut.
-- Une demande en attente ne peut être traitée qu'une fois.
-- ------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS trg_correction_status_transition
BEFORE UPDATE OF status ON mark_correction_requests
FOR EACH ROW
WHEN NOT (
    OLD.status = 'pending'
    AND NEW.status IN ('approved', 'rejected')
)
BEGIN
    SELECT RAISE(ABORT, 'Transition de statut de correction interdite.');
END;

-- ------------------------------------------------------------
-- 8. Index pour retrouver rapidement les demandes.
-- ------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_correction_requests_status
ON mark_correction_requests(status, created_at);

CREATE INDEX IF NOT EXISTS idx_correction_requests_mark
ON mark_correction_requests(mark_id, created_at);

-- ============================================================
-- FIN DE LA MIGRATION 0007
-- ============================================================
