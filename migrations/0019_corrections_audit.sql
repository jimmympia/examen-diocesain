-- ============================================================
-- MIGRATION 0019 : AUDIT AUTOMATIQUE DES CORRECTIONS
-- Projet : Examens Diocesains
-- ============================================================

PRAGMA foreign_keys = ON;

-- ------------------------------------------------------------
-- 1. SUPPRIMER LES ANCIENS DÉCLENCHEURS DE LA 0019
--    S'ils existent, afin d'éviter les doublons.
-- ------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_correction_request_audit_insert;

DROP TRIGGER IF EXISTS trg_correction_request_audit_review;

-- ------------------------------------------------------------
-- 2. VÉRIFIER QUE LES DÉCLENCHEURS DE LA MIGRATION 0010
--    RESTENT LES SEULS RESPONSABLES DE L'AUDIT.
-- ------------------------------------------------------------

-- La migration 0010 conserve :
-- trg_correction_audit_insert
-- trg_correction_audit_approved
-- trg_correction_audit_rejected

-- Ces déclencheurs enregistrent automatiquement :
-- - la création d'une demande ;
-- - son approbation ;
-- - son rejet.
--
-- Ils conservent également les adresses IP et les dates
-- associées aux opérations.

-- ============================================================
-- FIN DE LA MIGRATION 0019
-- ============================================================
