-- ============================================================
-- MIGRATION 0021 : SUPPRESSION DES DOUBLONS D'AUDIT
-- Projet : Examens Diocésains
-- ============================================================

PRAGMA foreign_keys = ON;

-- ------------------------------------------------------------
-- Supprimer les anciens déclencheurs d'audit des corrections.
-- Les nouveaux déclencheurs de la migration 0020 les remplacent.
-- ------------------------------------------------------------

DROP TRIGGER IF EXISTS trg_correction_audit_insert;

DROP TRIGGER IF EXISTS trg_correction_audit_approved;

DROP TRIGGER IF EXISTS trg_correction_audit_rejected;

-- ============================================================
-- FIN DE LA MIGRATION 0021
-- ============================================================
