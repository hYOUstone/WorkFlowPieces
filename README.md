# WorkFlowPieces

[Docker Compose](./docker-compose.yml) uruchamia całą aplikację: frontend,
API i bazę PostgreSQL. Wszystkie poniższe polecenia wykonuj w głównym
katalogu projektu.

Wymagany jest działający Docker z Compose. Jeśli używasz osobnego programu
`docker-compose`, zastąp nim `docker compose` w poniższych poleceniach.
Jeśli dostęp do Dockera wymaga dodatkowych uprawnień, poprzedź polecenie `sudo`.

## Pierwsze uruchomienie

Jeśli masz plik `workflowpieces-api/.env` ze starszej wersji, przenieś go
do głównego katalogu jako `.env`, zachowując dotychczasowe wartości.
Jeśli konfigurujesz projekt od nowa i nie masz jeszcze `.env`, wykonaj:

```bash
cp .env.example .env
```

W pliku `.env` ustaw `JWT_SECRET` (co najmniej 32 losowe znaki)
i `POSTGRES_PASSWORD`. Przy istniejącej bazie zachowaj jej dotychczasowe
hasło. Compose automatycznie odczytuje główny `.env` i przekazuje
usługom potrzebne ustawienia. Nie twórz osobnych plików `.env` w podkatalogach.
Główny `.env` jest ignorowany przez Git.

## Porty API i aplikacji

Jeśli domyślne porty są zajęte na serwerze, ustaw inne wolne porty w głównym
`.env`:

```dotenv
API_PORT=3002
FRONTEND_PORT=4200
```

Powyżej są wartości domyślne. Określają porty dostępne pod `localhost` na
hoście, nie zmieniają połączeń między kontenerami ani portu PostgreSQL.
`PORT` dotyczy tylko uruchamiania API przez npm. Domyślne `CORS_ORIGIN`
podąża za `FRONTEND_PORT`, chyba że ustawisz własną wartość.
Po zmianie portów uruchom `docker compose up -d`, żeby zastosować ustawienia.

## Uruchamianie w tle

Jeśli API lub frontend działa już przez `npm` lub `nohup`, zatrzymaj
te procesy, jeśli zajmują wybrane porty.

```bash
docker compose up -d --build
```

Otwórz [aplikację](http://localhost:4200) (użyj portu z `FRONTEND_PORT`,
jeśli go zmieniono). Flaga `-d` pozwala zamknąć terminal bez zatrzymywania
usług, dopóki działa silnik Docker. Jeśli Docker działa w WSL, nie wyłączaj
też samego WSL.

Na nowej bazie [utwórz pierwszego administratora](./workflowpieces-api/README.md#pierwszy-administrator-z-sql).

## Zatrzymywanie

```bash
docker compose stop
```

Polecenie zatrzymuje frontend, API i PostgreSQL bez usuwania danych ani
załączników. Wyłączenie silnika Docker domyślnie zatrzymuje także kontenery.
Jeśli masz włączone `live-restore`, najpierw użyj `stop`.

## Status i logi

```bash
docker compose ps
docker compose logs --tail=100
curl -fsS http://localhost:3002/api/health
```

Jeśli zmieniono `API_PORT`, użyj go w adresie sprawdzania stanu API.

Więcej informacji: [dokumentacja API](./workflowpieces-api/README.md)
i [dokumentacja frontendu](./workflowpieces-apk/README.md).
