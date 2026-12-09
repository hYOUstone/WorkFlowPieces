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
CREATE TABLE IF NOT EXISTS pieces (
 id BIGSERIAL PRIMARY KEY,
 nazwa VARCHAR(100) NOT NULL,
 kawalek TEXT,
 typ VARCHAR(100) NOT NULL,
 data_modyfikacji TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 uzytkownik_modyfikujacy BIGINT NOT NULL REFERENCES users(id),
 aktywny BOOLEAN NOT NULL DEFAULT TRUE
);

-- Aktualizacja baz sprzed wprowadzenia nazw i plików kawałków.
ALTER TABLE pieces
 ADD COLUMN IF NOT EXISTS nazwa VARCHAR(100),
 ALTER COLUMN kawalek DROP NOT NULL;
UPDATE pieces SET nazwa = 'Kawałek #' || id WHERE nazwa IS NULL;
ALTER TABLE pieces ALTER COLUMN nazwa SET NOT NULL;

DO $piece_types$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM pg_catalog.pg_constraint
  WHERE conrelid = 'pieces'::regclass AND conname = 'pieces_content_check'
 ) THEN
  UPDATE pieces SET typ = 'tekstowy' WHERE kawalek IS NOT NULL AND typ <> 'tekstowy';
  ALTER TABLE pieces ADD CONSTRAINT pieces_content_check CHECK (
   (typ = 'tekstowy' AND kawalek IS NOT NULL) OR
   (typ IN ('obrazkowy', 'filmowy') AND kawalek IS NULL)
  );
 END IF;
END;
$piece_types$;

CREATE INDEX IF NOT EXISTS pieces_type_idx ON pieces(typ);
CREATE INDEX IF NOT EXISTS pieces_active_idx ON pieces(aktywny);
CREATE TABLE IF NOT EXISTS files (
 piece_id BIGINT PRIMARY KEY REFERENCES pieces(id) ON DELETE CASCADE,
 path TEXT NOT NULL UNIQUE,
 nazwa TEXT NOT NULL,
 mime_type TEXT NOT NULL
);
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