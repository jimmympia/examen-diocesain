
-- ============================================================
-- MIGRATION 0021 : SUPPRESSION DES DOUBLONS D'AUDIT
-- Projet : Examens Diocésains
-- ============================================================

PRAGMA foreign_keys = ON;

-- Supprimer les anciens triggers d'audit.
-- Les nouveaux triggers de la migration 0020 les remplacent.

DROP TRIGGER IF EXISTS trg_correction_audit_insert;

DROP TRIGGER IF EXISTS trg_correction_audit_approved;

DROP TRIGGER IF EXISTS trg_correction_audit_rejected;
