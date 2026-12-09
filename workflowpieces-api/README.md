# WorkFlowPieces REST API

Serwer Node.js + Express + PostgreSQL. Node.js >=20.

## Start

1. `cp .env.example .env`
2. W `.env` ustaw `JWT_SECRET` (min. 32 losowe znaki), `POSTGRES_PASSWORD` oraz popraw `DATABASE_URL` tak, aby hasło było takie samo jak `POSTGRES_PASSWORD`.
3. `docker compose up -d`
4. `npm install`
5. `npm run dev`
6. Utwórz pierwszego administratora [z SQL](#pierwszy-administrator-z-sql) lub poleceniem `npm run create-admin -- LOGIN EMAIL HASLO`.
7. Test: `curl http://localhost:3000/api/health`

Schemat SQL uruchamia się automatycznie tylko przy **pierwszym** utworzeniu wolumenu PostgreSQL. Przy istniejącej bazie wykonaj migrację SQL ręcznie. Nie uruchamiaj `docker compose down -v`, jeśli chcesz zachować dane.

## Pierwszy administrator z SQL

Na istniejącej bazie `workflowpieces` otwórz nowy edytor SQL w DBeaverze. Wklej poniższy skrypt, ustaw adres e-mail i zastąp komentarz pełnym blokiem `DO $bootstrap_admin$ … $bootstrap_admin$;` z końca [schema.sql](./sql/schema.sql).

```sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;
SET LOCAL workflowpieces.bootstrap_admin_email = 'admin@example.com';

WITH dane AS (SELECT CAST(:haslo_administratora AS text) AS haslo)
SELECT set_config(
  'workflowpieces.bootstrap_admin_hash',
  CASE WHEN char_length(haslo) >= 12 AND octet_length(haslo) <= 72
       THEN crypt(haslo, gen_salt('bf', 12))
       ELSE 'invalid'
  END,
  true
) <> 'invalid' AS ustawiono_hash
FROM dane;

-- Wklej tutaj blok DO $bootstrap_admin$ ze schematu.
```

W preferencjach wykonania skryptów DBeavera ustaw **Commit type → At script end** i **Error handling → Stop + rollback**, żeby całość działała w jednej transakcji. Uruchom skrypt przez `Alt+X` i podaj nowe hasło w oknie parametrów (min. 12 znaków, maks. 72 bajty). Nie wpisuj hasła do zapisywanego pliku. `pgcrypto` tworzy hash bcrypt zgodny z API.

Blok tworzy aktywne konto z loginem `admin`, tylko gdy nie ma jeszcze konta z rolą `admin`. Bez jawnego podania e-maila i hasha schemat nie tworzy domyślnego konta. Po utworzeniu konta do aplikacji logujesz się **adresem e-mail** i podanym hasłem.

## Endpointy

| Metoda | Ścieżka | Opis | Autoryzacja |
|---|---|---|---|
| POST | /api/users | Tworzenie konta | Admin |
| GET | /api/users | Lista kont | Admin |
| PATCH | /api/users/:id | Zmiana roli, blokada, hasło | Admin |
| POST | /api/auth/login | Logowanie | Nie |
| POST | /api/auth/refresh | Odświeżenie tokenów (rotacja) | refreshToken |
| POST | /api/auth/logout | Unieważnienie refresh tokenu | refreshToken |
| GET | /api/auth/me | Profil | Bearer JWT |
| GET | /api/pieces?page=1&limit=20&typ=js&aktywny=true | Lista | Bearer JWT |
| GET | /api/pieces/:id | Szczegóły | Bearer JWT |
| POST | /api/pieces | Utworzenie | Bearer JWT |
| PATCH/PUT | /api/pieces/:id | Aktualizacja | Bearer JWT |
| DELETE | /api/pieces/:id | Dezaktywacja (soft delete) | Bearer JWT |
| GET | /api/pieces/:id/history | Historia aktualizacji | Admin |
| GET | /api/health | Stan bazy | Nie |

### Przykładowe żądania

```bash
curl -X POST http://localhost:3000/api/users -H 'Content-Type: application/json' -H 'Authorization: Bearer TOKEN_ADMINA' -d '{"username":"tester","email":"tester@example.com","password":"SilneHaslo123!","role":"user"}'
curl -X POST http://localhost:3000/api/auth/login -H 'Content-Type: application/json' -d '{"email":"tester@example.com","password":"SilneHaslo123!"}'
curl -X POST http://localhost:3000/api/pieces -H 'Content-Type: application/json' -H 'Authorization: Bearer TWOJ_ACCESS_TOKEN' -d '{"kawalek":"console.log(1)","typ":"javascript","aktywny":true}'
```

### Ważne

- Publiczny endpoint rejestracji nie istnieje.
- `DELETE` oznacza dezaktywację, nie fizyczne usunięcie.
- Historia zapisuje poprzedni stan przy PUT/PATCH. Soft delete nie tworzy osobnego wpisu w historii (do rozbudowy).
- Produkcja: HTTPS na reverse proxy, silne sekrety, backup bazy, aktualizacje zależności, zarządzanie migracjami, testy automatyczne i dodatkowe ograniczenie dostępu do danych według ról/właścicieli.
- JWT trzymaj w pamięci klienta, refresh token najlepiej przenieść do HttpOnly Secure cookie przy wdrożeniu przeglądarkowym. Aktualny przykład zwraca oba tokeny w JSON.

## Role i uprawnienia

- `admin`: zarządza kontami (tworzenie, lista, zmiana roli, aktywności i hasła), wszystkimi kawałkami oraz historią.
- `user`: logowanie, profil, CRUD kawałków; brak dostępu do zarządzania kontami i historii.
- Konta tworzy wyłącznie admin przez `POST /api/users`. Brak publicznej rejestracji.
- Zablokowanie konta lub zmiana roli unieważnia refresh tokeny. Access token jest dodatkowo weryfikowany z bazą przy każdym żądaniu.
- Nie można zablokować ostatniego aktywnego administratora ani odebrać sobie własnych uprawnień.
- Nie przekazuj hasła administracyjnego w historii powłoki w środowisku produkcyjnym; uruchamiaj bootstrap z bezpiecznym przekazaniem sekretu.
