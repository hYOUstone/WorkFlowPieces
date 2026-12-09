# WorkFlowPieces REST API

Serwer Node.js + Express + PostgreSQL. Node.js >=20.

## Start

1. `cp .env.example .env`
2. W `.env` ustaw `JWT_SECRET` (min. 32 losowe znaki), `POSTGRES_PASSWORD` oraz popraw `DATABASE_URL` tak, aby hasło było takie samo jak `POSTGRES_PASSWORD`.
3. `docker compose up -d`. Jeśli baza już istnieje, wykonaj [aktualizację schematu](#aktualizacja-istniejącej-bazy).
4. `npm install`
5. `npm run dev`
6. Utwórz pierwszego administratora [z SQL](#pierwszy-administrator-z-sql) lub poleceniem `npm run create-admin -- LOGIN EMAIL HASLO`.
7. Test: `curl http://localhost:3000/api/health`

Plik [schema.sql](./sql/schema.sql) zarówno inicjalizuje pustą bazę aplikacji, jak i aktualizuje istniejący schemat. Docker Compose wykonuje go automatycznie tylko przy **pierwszym** utworzeniu wolumenu PostgreSQL.

Testy integracyjne (`npm test`) wymagają adresu osobnej bazy w `TEST_DATABASE_URL`. Używają tymczasowego schematu i katalogu plików. Bez tej zmiennej są pomijane.

### Aktualizacja istniejącej bazy

W DBeaverze połącz się z bazą `workflowpieces` jako właściciel schematu (w Docker Compose: `workflow`). Przed uruchomieniem nowego API wykonaj cały [schema.sql](./sql/schema.sql) jako skrypt (`Alt+X`). Nie trzeba uruchamiać dodatkowej migracji ani usuwać wolumenu. Skrypt można wykonać ponownie.

Aktualizacja tworzy tabelę `files` i zmienia dawne etykiety typu (np. `javascript`) na `tekstowy`, bez zmiany treści kawałków. Uzupełnia też brakujące nazwy (`Kawałek #ID`). Zachowuje istniejące nazwy i powiązania z plikami.

## Pierwszy administrator z SQL

Po wdrożeniu schematu połącz się w DBeaverze z bazą `workflowpieces` jako właściciel schematu (w Docker Compose: `workflow`). W nowym edytorze SQL wykonaj poniższe zapytanie (`Ctrl+Enter`):

```sql
SELECT workflowpieces_create_first_admin(
  CAST(:email_administratora AS text),
  CAST(:haslo_administratora AS text)
) AS wynik;
```

W oknie parametrów podaj e-mail i hasło (min. 12 znaków, maks. 72 bajty). Nie zapisuj hasła w pliku SQL. Funkcja używa `pgcrypto`, aby zapisać tylko hash bcrypt. Jeśli automatyczne zatwierdzanie jest wyłączone, po utworzeniu konta zatwierdź zmiany przyciskiem **Commit**.

Sam schemat nie tworzy konta. Zapytanie zwraca komunikat o utworzeniu aktywnego konta `admin` albo o tym, że administrator już istnieje. Po utworzeniu konta zaloguj się do aplikacji **adresem e-mail** i podanym hasłem.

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
| GET | /api/pieces?page=1&limit=20&typ=tekstowy&aktywny=true | Lista | Bearer JWT |
| GET | /api/pieces/:id | Szczegóły | Bearer JWT |
| GET | /api/pieces/:id/file | Pobranie pliku kawałka | Bearer JWT |
| POST | /api/pieces | Utworzenie | Bearer JWT |
| PATCH/PUT | /api/pieces/:id | Aktualizacja | Bearer JWT |
| DELETE | /api/pieces/:id | Dezaktywacja (soft delete) | Bearer JWT |
| GET | /api/pieces/:id/history | Historia aktualizacji | Admin |
| GET | /api/health | Stan bazy | Nie |

### Przykładowe żądania

Przy tworzeniu kawałka `nazwa` jest wymagana (od 1 do 100 znaków po usunięciu skrajnych spacji). `PATCH` lub `PUT` może zmienić samą nazwę; pominięcie pola zachowuje dotychczasową wartość.

```bash
curl -X POST http://localhost:3000/api/users -H 'Content-Type: application/json' -H 'Authorization: Bearer TOKEN_ADMINA' -d '{"username":"tester","email":"tester@example.com","password":"SilneHaslo123!","role":"user"}'
curl -X POST http://localhost:3000/api/auth/login -H 'Content-Type: application/json' -d '{"email":"tester@example.com","password":"SilneHaslo123!"}'
curl -X POST http://localhost:3000/api/pieces -H 'Content-Type: application/json' -H 'Authorization: Bearer TWOJ_ACCESS_TOKEN' -d '{"nazwa":"Przykładowy log","kawalek":"console.log(1)","typ":"tekstowy","aktywny":true}'
curl -X POST http://localhost:3000/api/pieces -H 'Authorization: Bearer TWOJ_ACCESS_TOKEN' -F 'nazwa=Przykładowy obraz' -F 'typ=obrazkowy' -F 'plik=@obraz.png'
curl -X POST http://localhost:3000/api/pieces -H 'Authorization: Bearer TWOJ_ACCESS_TOKEN' -F 'nazwa=Przykładowy film' -F 'typ=filmowy' -F 'plik=@film.mp4'
curl -X PATCH http://localhost:3000/api/pieces/1 -H 'Content-Type: application/json' -H 'Authorization: Bearer TWOJ_ACCESS_TOKEN' -d '{"nazwa":"Log diagnostyczny"}'
```

### Pliki kawałków

- Typ `tekstowy` wymaga pola `kawalek` i nie przyjmuje pliku. Typy `obrazkowy` i `filmowy` przyjmują jeden plik w polu `plik` (`multipart/form-data`) zamiast tekstu. Obrazy: JPG, PNG, GIF, WebP; filmy: MP4, WebM. Limit: 100 MiB na plik.
- Edycja kawałka multimedialnego bez nowego pliku zachowuje obecny plik, jeśli typ nie uległ zmianie. Zmiana typu wymaga nowej treści lub pliku. Podmiana pliku lub przejście na tekst usuwa nieużywany plik z dysku; historia zachowuje jego metadane. Dezaktywacja zachowuje treść i plik.
- `files.path` przechowuje ścieżkę względną względem [uploads/](./uploads/) (można ustawić inny katalog przez `UPLOAD_DIR`). Pliki nie są publiczne, odczyt wymaga zalogowania. Do kopii zapasowej bazy dołącz również katalog plików.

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
