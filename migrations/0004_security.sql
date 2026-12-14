
-- =====================================================
-- MIGRATION 0004 : RENFORCEMENT DE LA SECURITE
-- =====================================================

PRAGMA foreign_keys = ON;

-- Une seule ligne de compte administrateur est autorisée.
CREATE UNIQUE INDEX IF NOT EXISTS
idx_users_single_admin
ON users(role)
WHERE role = 'admin';

-- Stockage des compteurs de limitation des connexions.
-- Les clés sont des empreintes, pas les identifiants ou IP bruts.
CREATE TABLE IF NOT EXISTS login_rate_limits (
    rate_key TEXT PRIMARY KEY,
    window_started_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0
        CHECK (attempts >= 0),
    blocked_until TEXT,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Facilite le nettoyage périodique des anciens compteurs.
CREATE INDEX IF NOT EXISTS
idx_login_rate_limits_updated
ON login_rate_limits(updated_at);

-- =====================================================
-- FIN DE LA MIGRATION 0004
-- =====================================================
