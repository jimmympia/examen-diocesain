PRAGMA foreign_keys = ON;

-- ============================================================
-- SESSIONS D'AUTHENTIFICATION
-- ============================================================

CREATE TABLE sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    FOREIGN KEY (user_id)
        REFERENCES users(id)
        ON DELETE CASCADE
);

-- Recherche des sessions par utilisateur
CREATE INDEX idx_sessions_user
ON sessions(user_id);

-- Nettoyage et vérification des sessions expirées
CREATE INDEX idx_sessions_expiry
ON sessions(expires_at);
