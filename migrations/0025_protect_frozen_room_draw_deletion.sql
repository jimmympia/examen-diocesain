
PRAGMA foreign_keys = ON;

-- Autorisation temporaire de suppression d'un tirage
CREATE TABLE room_draw_delete_authorizations (
    draw_id INTEGER PRIMARY KEY,
    authorized_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Protéger les affectations des tirages validés
CREATE TRIGGER trg_room_assignment_no_delete_frozen
BEFORE DELETE ON room_assignments
WHEN EXISTS (
    SELECT 1
    FROM room_draws
    WHERE id = OLD.draw_id
      AND status = 'frozen'
)
AND NOT EXISTS (
    SELECT 1
    FROM room_draw_delete_authorizations
    WHERE draw_id = OLD.draw_id
)
BEGIN
    SELECT RAISE(
        ABORT,
        'Suppression interdite : ce plan de salle est validé.'
    );
END;

-- Protéger la suppression des tirages validés
CREATE TRIGGER trg_room_draw_no_delete_frozen
BEFORE DELETE ON room_draws
WHEN OLD.status = 'frozen'
AND NOT EXISTS (
    SELECT 1
    FROM room_draw_delete_authorizations
    WHERE draw_id = OLD.id
)
BEGIN
    SELECT RAISE(
        ABORT,
        'Un plan validé ne peut pas être supprimé sans autorisation.'
    );
END;
