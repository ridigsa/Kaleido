-- =====================================================================
-- 0005: headline venues
-- =====================================================================

-- The Events page lists events in the main auditorium and on the library
-- lawn first, as the fest's headliners. A flag on the room, set by the seed
-- and by admins, says which rooms those are, so a renamed room keeps it.

ALTER TABLE rooms ADD COLUMN is_headline boolean NOT NULL DEFAULT false;

UPDATE rooms SET is_headline = true WHERE name IN ('Auditorium', 'Library Lawns Stage');
