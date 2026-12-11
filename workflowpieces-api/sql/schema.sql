BEGIN;

CREATE TABLE IF NOT EXISTS users (
 id BIGSERIAL PRIMARY KEY,
 username VARCHAR(80) NOT NULL UNIQUE,
 email VARCHAR(254) NOT NULL UNIQUE,
 password_hash TEXT NOT NULL,
 role VARCHAR(20) NOT NULL DEFAULT 'user' CHECK(role IN ('user','admin')),
 active BOOLEAN NOT NULL DEFAULT TRUE,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS categories (
 id BIGSERIAL PRIMARY KEY,
 nazwa VARCHAR(120) NOT NULL UNIQUE CHECK (char_length(btrim(nazwa)) > 0)
);
CREATE TABLE IF NOT EXISTS pieces (
 id BIGSERIAL PRIMARY KEY,
 nazwa VARCHAR(254) NOT NULL,
 kawalek TEXT,
 data_modyfikacji TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 uzytkownik_modyfikujacy BIGINT NOT NULL REFERENCES users(id),
 category_id BIGINT REFERENCES categories(id),
 aktywny BOOLEAN NOT NULL DEFAULT TRUE
);

-- Aktualizacja starszej bazy bez zmiany treści i powiązań z plikami.
ALTER TABLE pieces
 ADD COLUMN IF NOT EXISTS nazwa VARCHAR(254),
 ADD COLUMN IF NOT EXISTS category_id BIGINT REFERENCES categories(id),
 ALTER COLUMN kawalek DROP NOT NULL,
 DROP COLUMN IF EXISTS typ;
UPDATE pieces SET nazwa = 'Kawałek #' || id WHERE nazwa IS NULL;
ALTER TABLE pieces ALTER COLUMN nazwa SET NOT NULL;
INSERT INTO categories(nazwa)
 SELECT 'Bez kategorii' WHERE EXISTS (SELECT 1 FROM pieces WHERE category_id IS NULL)
 ON CONFLICT (nazwa) DO NOTHING;
UPDATE pieces SET category_id = (SELECT id FROM categories WHERE nazwa = 'Bez kategorii')
 WHERE category_id IS NULL;
ALTER TABLE pieces ALTER COLUMN category_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS pieces_active_idx ON pieces(aktywny);
CREATE INDEX IF NOT EXISTS pieces_category_idx ON pieces(category_id);
CREATE TABLE IF NOT EXISTS tags (
 id BIGSERIAL PRIMARY KEY,
 nazwa VARCHAR(120) NOT NULL UNIQUE CHECK (char_length(btrim(nazwa)) > 0)
);
CREATE TABLE IF NOT EXISTS piece_tags (
 piece_id BIGINT NOT NULL REFERENCES pieces(id) ON DELETE CASCADE,
 tag_id BIGINT NOT NULL REFERENCES tags(id),
 PRIMARY KEY (piece_id, tag_id)
);
CREATE INDEX IF NOT EXISTS piece_tags_tag_idx ON piece_tags(tag_id, piece_id);
CREATE TABLE IF NOT EXISTS files (
 piece_id BIGINT NOT NULL REFERENCES pieces(id) ON DELETE CASCADE,
 path TEXT NOT NULL UNIQUE,
 nazwa TEXT NOT NULL,
 mime_type TEXT NOT NULL
);

ALTER TABLE files
 ADD COLUMN IF NOT EXISTS id BIGINT GENERATED ALWAYS AS IDENTITY,
 ADD COLUMN IF NOT EXISTS rodzaj TEXT GENERATED ALWAYS AS (
  CASE split_part(mime_type, '/', 1) WHEN 'image' THEN 'obraz' WHEN 'video' THEN 'film' END
 ) STORED NOT NULL;
DO $files_primary_key$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM pg_catalog.pg_constraint
  WHERE conrelid = 'files'::regclass AND conname = 'files_attachment_pkey'
 ) THEN
  ALTER TABLE files DROP CONSTRAINT IF EXISTS files_pkey,
   DROP CONSTRAINT IF EXISTS files_piece_rodzaj_pkey,
   ADD CONSTRAINT files_attachment_pkey PRIMARY KEY (id);
 END IF;
END;
$files_primary_key$;
CREATE INDEX IF NOT EXISTS files_piece_order_idx ON files(piece_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS files_one_film_idx ON files(piece_id) WHERE rodzaj = 'film';

CREATE TABLE IF NOT EXISTS refresh_tokens (
 id BIGSERIAL PRIMARY KEY,
 user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 token_hash CHAR(64) NOT NULL UNIQUE,
 expires_at TIMESTAMPTZ NOT NULL,
 revoked_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS refresh_user_idx ON refresh_tokens(user_id);
CREATE TABLE IF NOT EXISTS piece_history (
 id BIGSERIAL PRIMARY KEY,
 piece_id BIGINT NOT NULL REFERENCES pieces(id),
 changed_by BIGINT NOT NULL REFERENCES users(id),
 changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 action VARCHAR(20) NOT NULL,
 previous_value JSONB
);

CREATE OR REPLACE FUNCTION workflowpieces_create_first_admin(email_input text, password_input text)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER
AS $bootstrap_admin$
DECLARE
 admin_email text := lower(btrim(email_input));
BEGIN
 IF admin_email IS NULL OR char_length(admin_email) > 254
    OR admin_email !~ '^(?![.])(?!.*[.][.])[a-z0-9_''+.-]*[a-z0-9_+-]@([a-z0-9][a-z0-9-]*[.])+[a-z]{2,}$' THEN
  RAISE EXCEPTION 'Bootstrap administratora: podaj poprawny adres e-mail.';
 END IF;
 IF password_input IS NULL OR char_length(password_input) < 12 OR octet_length(password_input) > 72 THEN
  RAISE EXCEPTION 'Bootstrap administratora: haslo musi miec co najmniej 12 znakow i maksymalnie 72 bajty.';
 END IF;

 LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE;
 IF EXISTS (SELECT 1 FROM users WHERE role = 'admin') THEN
  RETURN 'Konto administratora istnieje. Nie zmieniono kont.';
 END IF;

 CREATE EXTENSION IF NOT EXISTS pgcrypto;
 INSERT INTO users (username, email, password_hash, role)
 VALUES ('admin', admin_email, crypt(password_input, gen_salt('bf', 12)), 'admin');
 RETURN 'Utworzono pierwszego administratora.';
END;
$bootstrap_admin$;

REVOKE EXECUTE ON FUNCTION workflowpieces_create_first_admin(text, text) FROM PUBLIC;

COMMIT;

-- Wprowadzanie admina
-- SELECT workflowpieces_create_first_admin(
--   'mtomaszewski@szpital.siedlce.pl',
--   CAST(:haslo AS text)
-- ) AS wynik;