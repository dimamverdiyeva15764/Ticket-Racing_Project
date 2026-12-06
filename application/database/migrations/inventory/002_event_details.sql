-- inventory_db 002 – descriptive event fields shown by the web frontend (optional, nullable).
ALTER TABLE events ADD COLUMN IF NOT EXISTS description STRING NULL;
ALTER TABLE events ADD COLUMN IF NOT EXISTS category    STRING NULL;
ALTER TABLE events ADD COLUMN IF NOT EXISTS image_url   STRING NULL;
