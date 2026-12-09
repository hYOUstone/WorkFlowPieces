BEGIN;

ALTER TABLE pieces ADD COLUMN IF NOT EXISTS nazwa VARCHAR(100);
UPDATE pieces SET nazwa = 'Kawałek #' || id WHERE nazwa IS NULL;
ALTER TABLE pieces ALTER COLUMN nazwa SET NOT NULL;

ALTER TABLE pieces ALTER COLUMN kawalek DROP NOT NULL;
UPDATE pieces SET typ = 'tekstowy' WHERE kawalek IS NOT NULL AND typ <> 'tekstowy';
ALTER TABLE pieces DROP CONSTRAINT IF EXISTS pieces_content_check;
ALTER TABLE pieces ADD CONSTRAINT pieces_content_check CHECK (
  (typ = 'tekstowy' AND kawalek IS NOT NULL) OR
  (typ IN ('obrazkowy', 'filmowy') AND kawalek IS NULL)
);

CREATE TABLE IF NOT EXISTS files (
 piece_id BIGINT PRIMARY KEY REFERENCES pieces(id) ON DELETE CASCADE,
 path TEXT NOT NULL UNIQUE,
 nazwa TEXT NOT NULL,
 mime_type TEXT NOT NULL
);

COMMIT;
