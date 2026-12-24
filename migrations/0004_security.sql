
-- =====================================================
-- MIGRATION 0004 : RENFORCEMENT DE LA SECURITE
-- Projet : Examens Diocesains
-- =====================================================

PRAGMA foreign_keys = ON;

-- -----------------------------------------------------
-- 1. Un seul compte administrateur autorisé
-- -----------------------------------------------------

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_single_admin
ON users(role)
WHERE role = 'admin';

-- -----------------------------------------------------
-- 2. Compteurs de limitation des connexions
-- Les clés sont des empreintes, jamais les identifiants
-- ou les adresses IP brutes.
-- -----------------------------------------------------

CREATE TABLE IF NOT EXISTS login_rate_limits (
    rate_key TEXT PRIMARY KEY,

    window_started_at TEXT NOT NULL,

    attempts INTEGER NOT NULL DEFAULT 0
        CHECK (attempts >= 0),

    blocked_until TEXT,

    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- -----------------------------------------------------
-- 3. Index pour le nettoyage périodique des compteurs
-- -----------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_login_rate_limits_updated
ON login_rate_limits(updated_at);

-- =====================================================
-- FIN DE LA MIGRATION 0004
-- =====================================================
