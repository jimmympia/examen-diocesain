PRAGMA foreign_keys = ON;

-- Autoriser la suppression des affectations
-- appartenant à un tirage déjà validé.
DROP TRIGGER IF EXISTS
trg_room_assignment_no_delete_frozen;

-- Autoriser la suppression d'un tirage validé.
DROP TRIGGER IF EXISTS
trg_room_draw_no_delete_frozen;
