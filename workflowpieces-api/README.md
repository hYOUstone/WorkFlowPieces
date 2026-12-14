# WorkFlowPieces REST API

Serwer Node.js + Express + PostgreSQL. Przy uruchamianiu poza Dockerem wymagany Node.js >=20.

## Start

Przygotuj [główny plik `.env`](../README.md#pierwsze-uruchomienie). Przy
uruchamianiu API poza Dockerem dopasuj także hasło w `DATABASE_URL` do
`POSTGRES_PASSWORD`. W kontenerze Compose ustawia adres bazy automatycznie.

### Cała aplikacja w tle (Docker Compose)

[Plik Compose](../docker-compose.yml) jest w głównym katalogu repozytorium.
Jeśli API lub frontend już zajmują [wybrane porty](../README.md#porty-api-i-aplikacji)
poza Dockerem, zatrzymaj te procesy przed uruchomieniem kontenerów.
W głównym katalogu wykonaj:

```bash
docker compose up -d --build
```

W instalacji z osobnym programem `docker-compose` zamiast `docker compose`
użyj `docker-compose` z tymi samymi argumentami. Flaga `-d` pozwala zamknąć
terminal bez zatrzymywania kontenerów, dopóki działa Docker.

- Aplikacja: <http://localhost:4200> (port `FRONTEND_PORT`)
- Stan API i bazy: `curl -fsS http://localhost:3002/api/health` (port `API_PORT`)
- Logi: `docker compose logs -f api frontend`
- Zatrzymanie wszystkich trzech usług bez usuwania danych:
  `docker compose stop`

Domyślnie wyłączenie silnika Docker również zatrzymuje kontenery. Jeśli Docker
ma włączone `live-restore`, najpierw użyj `stop`, aby zamknąć usługi projektu.

Zachowana nazwa projektu `workflowpieces-api` pozwala użyć dotychczasowego
wolumenu `postgres_data`. Załączniki pozostają w [uploads/](./uploads/).
Jeśli używasz innego katalogu, ustaw `UPLOAD_DIR` na jego pełną ścieżkę na
hoście. Katalog musi istnieć i być zapisywalny dla użytkownika kontenera
(`node`, UID 1000).

Jeśli baza wymaga [aktualizacji schematu](#aktualizacja-istniejącej-bazy),
wykonaj ją przed uruchomieniem nowego API. Na nowej bazie [utwórz pierwszego
administratora](#pierwszy-administrator-z-sql).

### API uruchamiane przez npm

1. W głównym katalogu uruchom samą bazę: `docker compose up -d db`. Jeśli baza już istnieje, wykonaj [aktualizację schematu](#aktualizacja-istniejącej-bazy).
2. W katalogu API wykonaj `npm ci`, następnie `npm run dev`.
3. Utwórz pierwszego administratora [z SQL](#pierwszy-administrator-z-sql) lub poleceniem `npm run create-admin -- LOGIN EMAIL HASLO`.
4. Test: `curl http://localhost:3000/api/health`

Na serwerze uruchom API z tego katalogu na wolnym porcie, np. `3002`:

```bash
PORT=3002 npm start
```

`PORT` z polecenia ma pierwszeństwo przed wartością w głównym `.env`. Tego samego portu
użyj w żądaniach (np. `curl http://localhost:3002/api/health`) i w konfiguracji
reverse proxy, jeśli z niego korzystasz.

Plik [schema.sql](./sql/schema.sql) zarówno inicjalizuje pustą bazę aplikacji, jak i aktualizuje istniejący schemat. Docker Compose wykonuje go automatycznie tylko przy **pierwszym** utworzeniu wolumenu PostgreSQL.

Testy integracyjne (`npm test`) wymagają adresu osobnej bazy w `TEST_DATABASE_URL`. Używają tymczasowego schematu i katalogu plików. Bez tej zmiennej są pomijane.

### Aktualizacja istniejącej bazy

W DBeaverze połącz się z bazą `workflowpieces` jako właściciel schematu (w Docker Compose: `workflow`). Przed uruchomieniem nowego API wykonaj cały [schema.sql](./sql/schema.sql) jako skrypt (`Alt+X`). Nie trzeba uruchamiać dodatkowej migracji ani usuwać wolumenu. Skrypt można wykonać ponownie.

Aktualizacja nadaje identyfikatory plikom w tabeli `files`, aby jeden kawałek mógł mieć kilka obrazów i jeden film. Zachowuje dotychczasowe nazwy, ścieżki i powiązania. W starszych bazach uzupełnia też brakujące nazwy kawałków (`Kawałek #ID`) i usuwa kolumnę `pieces.typ`. Istniejące kawałki bez kategorii otrzymują kategorię „Bez kategorii”; skrypt tworzy ją w razie potrzeby. Tabele `tags` i `piece_tags` dodają obsługę tagów; istniejące kawałki początkowo nie mają tagów.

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
| GET | /api/categories | Lista kategorii | Bearer JWT |
| POST | /api/categories | Utworzenie kategorii | Admin |
| PATCH | /api/categories/:id | Zmiana nazwy kategorii | Admin |
| DELETE | /api/categories/:id | Usunięcie nieużywanej kategorii | Admin |
| GET | /api/tags | Lista tagów | Bearer JWT |
| POST | /api/tags | Utworzenie tagu | Admin |
| PATCH | /api/tags/:id | Zmiana nazwy tagu | Admin |
| DELETE | /api/tags/:id | Usunięcie nieużywanego tagu | Admin |
| POST | /api/auth/login | Logowanie | Nie |
| POST | /api/auth/refresh | Odświeżenie tokenów (rotacja) | refreshToken |
| POST | /api/auth/logout | Unieważnienie refresh tokenu | refreshToken |
| GET | /api/auth/me | Profil | Bearer JWT |
| GET | /api/pieces?page=1&limit=20&aktywny=true&category_id=1&nazwa=log | Lista | Bearer JWT |
| GET | /api/pieces/:id | Szczegóły | Bearer JWT |
| GET | /api/pieces/:id/file/:plikId | Pobranie konkretnego załącznika | Bearer JWT |
| POST | /api/pieces | Utworzenie | Bearer JWT |
| PATCH/PUT | /api/pieces/:id | Aktualizacja | Bearer JWT |
| DELETE | /api/pieces/:id | Dezaktywacja (soft delete) | Bearer JWT |
| DELETE | /api/pieces/:id/permanent | Trwałe usunięcie wraz z załącznikami i historią | Admin |
| GET | /api/pieces/:id/history | Historia aktualizacji | Admin |
| GET | /api/health | Stan bazy | Nie |

### Przykładowe żądania

Przy tworzeniu kawałka `nazwa` jest wymagana. Po usunięciu skrajnych białych znaków jej długość jest liczona w znakach Unicode i nie może przekraczać limitu kolumny `pieces.nazwa`. `GET /api/pieces` zwraca ten limit jako liczbę `maxNameLength` (254 w nowych bazach według [schema.sql](./sql/schema.sql)). `PATCH` lub `PUT` może zmienić samą nazwę; pominięcie pola zachowuje dotychczasową wartość.

Administrator najpierw tworzy kategorię (`nazwa`, maks. 120 znaków). Kawałek musi mieć przypisane `category_id` istniejącej kategorii, przekazane jako identyfikator tekstowy; `PATCH`/`PUT` zachowuje je, jeśli pole jest pominięte. Lista kawałków zwraca także nazwę `kategoria`. Usunięcie kategorii przypisanej do jakiegokolwiek kawałka jest blokowane odpowiedzią `409`, również dla nieaktywnych kawałków.

`GET /api/pieces` przyjmuje opcjonalne filtry `category_id` (identyfikator jednej kategorii), `nazwa` (fragment nazwy bez rozróżniania wielkości liter) i `aktywny` (`true` lub `false`). W `nazwa` skrajne białe znaki są pomijane, a pusty fragment nie zawęża wyników. Podane filtry muszą być spełnione jednocześnie; `total` liczy dopasowania przed paginacją.

Administrator zarządza tagami jak kategoriami (`nazwa`, maks. 120 znaków). Usunięcie tagu przypisanego do dowolnego kawałka zwraca `409`. Kawałek może mieć wiele tagów lub nie mieć żadnego. Pole `tag_ids` w JSON to tablica unikalnych identyfikatorów tekstowych; przy edycji pominięcie pola zachowuje tagi, a pusta tablica usuwa wszystkie przypisania. W `multipart/form-data` pole `tag_ids` zawiera tablicę JSON, np. `["1","2"]` lub `[]`. Lista, szczegóły i odpowiedź zapisu zawierają `tagi` jako tablicę obiektów `{id,nazwa}`; historia przechowuje wcześniejsze tagi. Trwałe usunięcie kawałka usuwa jego przypisania, ale nie same tagi.

Filtr `tag_ids=1,2` w `GET /api/pieces` wymaga obecności **wszystkich** podanych tagów. Można go łączyć z pozostałymi filtrami; wyniki i `total` uwzględniają filtrowanie przed paginacją.

```bash
curl -X POST http://localhost:3000/api/users -H 'Content-Type: application/json' -H 'Authorization: Bearer TOKEN_ADMINA' -d '{"username":"tester","email":"tester@example.com","password":"SilneHaslo123!","role":"user"}'
curl -X POST http://localhost:3000/api/auth/login -H 'Content-Type: application/json' -d '{"email":"tester@example.com","password":"SilneHaslo123!"}'
curl -X POST http://localhost:3000/api/categories -H 'Content-Type: application/json' -H 'Authorization: Bearer TOKEN_ADMINA' -d '{"nazwa":"Przykładowa"}'
curl -X POST http://localhost:3000/api/tags -H 'Content-Type: application/json' -H 'Authorization: Bearer TOKEN_ADMINA' -d '{"nazwa":"SQL"}'
curl 'http://localhost:3000/api/pieces?tag_ids=1,2' -H 'Authorization: Bearer TWOJ_ACCESS_TOKEN'
curl -X POST http://localhost:3000/api/pieces -H 'Content-Type: application/json' -H 'Authorization: Bearer TWOJ_ACCESS_TOKEN' -d '{"nazwa":"Przykładowy log","kawalek":"console.log(1)","category_id":"1","aktywny":true}'
curl -X POST http://localhost:3000/api/pieces -H 'Authorization: Bearer TWOJ_ACCESS_TOKEN' -F 'nazwa=Przykładowa galeria' -F 'category_id=1' -F 'kawalek=Opis' -F 'obraz=@pierwszy.png' -F 'obraz=@drugi.png' -F 'film=@film.mp4'
curl -X PATCH http://localhost:3000/api/pieces/1 -H 'Content-Type: application/json' -H 'Authorization: Bearer TWOJ_ACCESS_TOKEN' -d '{"nazwa":"Log diagnostyczny"}'
```

### Pliki kawałków

- W `multipart/form-data` powtórz pole `obraz` dla każdego nowego obrazu. Do kawałka można dołączyć łącznie do 10 obrazów i jeden `film`. Kawałek musi zawierać tekst `kawalek` lub przynajmniej jeden załącznik. Opis załączników można wyczyścić przez `""` lub `null` w JSON. API sprawdza format na podstawie zawartości. Obrazy: JPG, PNG, GIF, WebP; filmy: MP4, WebM. Limit: 100 MiB na plik.
- Lista, szczegóły i odpowiedź zapisu zwracają `pliki.obrazy` w kolejności dodania i `pliki.film` (obiekt lub `null`). Metadane pliku zawierają `id` jako ciąg znaków oraz `path`, `nazwa` i `mime_type`. Dotychczasowe adresy `/file/obraz` i `/file/film` nadal zwracają pierwszy obraz lub film.
- Nowe obrazy są dopisywane, a nowy film zastępuje poprzedni. Aby usunąć wybrane obrazy, wyślij tablicę ich identyfikatorów w `usun_obrazy` w JSON albo powtórz pole `usun_obrazy` dla każdego identyfikatora w `multipart/form-data`. Film usuwa `usun_film: true`. Nieużywane pliki są usuwane z dysku; historia zachowuje ich metadane. Dezaktywacja zachowuje treść i załączniki.
- `files.path` przechowuje ścieżkę względną względem [uploads/](./uploads/) (można ustawić inny katalog przez `UPLOAD_DIR`). Pliki nie są publiczne, odczyt wymaga zalogowania. Do kopii zapasowej bazy dołącz również katalog plików.

### Ważne

- Publiczny endpoint rejestracji nie istnieje.
- `DELETE /api/pieces/:id` nadal oznacza tylko dezaktywację. `DELETE /api/pieces/:id/permanent` trwale usuwa kawałek, jego załączniki oraz historię i zwraca `204`. Jeśli rekordy usunięto z bazy, ale nie udało się usunąć wszystkich plików z dysku, odpowiedzią jest `500` z kodem `PIECE_FILE_CLEANUP_FAILED`; szczegóły pozostają w logu serwera.
- Historia zapisuje poprzedni stan przy PUT/PATCH. Soft delete nie tworzy osobnego wpisu w historii (do rozbudowy).
- Produkcja: HTTPS na reverse proxy, silne sekrety, backup bazy, aktualizacje zależności, zarządzanie migracjami, testy automatyczne i dodatkowe ograniczenie dostępu do danych według ról/właścicieli.
- JWT trzymaj w pamięci klienta, refresh token najlepiej przenieść do HttpOnly Secure cookie przy wdrożeniu przeglądarkowym. Aktualny przykład zwraca oba tokeny w JSON.

## Role i uprawnienia

- `admin`: zarządza kategoriami, tagami, kontami (tworzenie, lista, zmiana roli, aktywności i hasła), wszystkimi kawałkami oraz historią.
- `user`: logowanie, profil, odczyt kategorii i tagów, dodawanie, odczyt, edycja i dezaktywacja kawałków; brak dostępu do trwałego usuwania, zarządzania kategoriami, tagami i kontami oraz historii.
- Konta tworzy wyłącznie admin przez `POST /api/users`. Brak publicznej rejestracji.
- Zablokowanie konta lub zmiana roli unieważnia refresh tokeny. Access token jest dodatkowo weryfikowany z bazą przy każdym żądaniu.
- Nie można zablokować ostatniego aktywnego administratora ani odebrać sobie własnych uprawnień.
- Nie przekazuj hasła administracyjnego w historii powłoki w środowisku produkcyjnym; uruchamiaj bootstrap z bezpiecznym przekazaniem sekretu.
