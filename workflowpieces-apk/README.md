# WorkFlowPieces – klient WWW

Klient AngularJS 1.x do [WorkFlowPieces REST API](../workflowpieces-api/README.md).
AngularJS 1.x nie jest już wspierany. Ten klient ma służyć jako lokalny przykład,
nie do wdrożenia produkcyjnego.

## Uruchomienie

Najprościej uruchomić [całą aplikację w Docker Compose](../workflowpieces-api/README.md#cała-aplikacja-w-tle-docker-compose).
Po przygotowaniu konfiguracji API w głównym katalogu repozytorium wykonaj:

```bash
docker compose up -d --build
```

Otwórz <http://localhost:4200> lub użyj innego portu ustawionego w
[`FRONTEND_PORT`](../README.md#porty-api-i-aplikacji). Dzięki `-d` nie trzeba
zostawiać otwartego terminala ani uruchamiać API i Vite przez `nohup`.

### Uruchomienie frontendu przez npm

Wymagany Node.js 20 lub 22+. Najpierw uruchom [bazę i API](../workflowpieces-api/README.md#api-uruchamiane-przez-npm).
Ustaw `API_PROXY_TARGET` w głównym `.env`, jeśli API działa na innym
porcie niż `3000`. Możesz też nadpisać adres dla pojedynczego uruchomienia:

```bash
npm ci && API_PROXY_TARGET=http://127.0.0.1:3002 npm run dev
```

Bez `API_PROXY_TARGET` Vite przekazuje żądania `/api` na port `3000`, więc
klient nie potrzebuje danych logowania do PostgreSQL ani zmian w CORS.
`npm test` sprawdza obsługę sesji.
`npm run build` tworzy pliki statyczne w `dist/`; `npm run preview` pozwala
sprawdzić ten build lokalnie z tym samym proxy. Przy samodzielnym hostowaniu
plików statycznych host musi także przekazywać `/api` do backendu.

## Obsługa

- Logowanie, profil i wylogowanie przez `/api/auth`. Tokeny pozostają wyłącznie
  w pamięci strony; jej przeładowanie wymaga ponownego logowania. Po `401`
  klient próbuje odświeżyć sesję i ponowić żądanie raz.
- Lista kawałków z paginacją, dodawanie, edycja oraz dezaktywacja.
  Lista aktualizuje się automatycznie po zmianie kategorii, statusu lub wpisaniu
  fragmentu nazwy (bez rozróżniania wielkości liter). Filtry można łączyć.
  Można też zaznaczyć wiele tagów; wyświetlane są kawałki mające wszystkie wybrane tagi.
  Każdy kawałek wymaga wyboru kategorii z listy. Przed dodaniem pierwszego
  kawałka administrator musi utworzyć kategorię.
  Tagi są opcjonalne. Administrator dodaje i edytuje je w widoku **Tagi**;
  każdy użytkownik może przypisać wiele tagów podczas dodawania lub edycji kawałka.
  Tag przypisany do kawałka trzeba najpierw z niego usunąć, aby go skasować.
  Nazwa jest widoczna na liście i wymagana przy dodawaniu oraz edycji. Formularz pokazuje limit pobrany z bazy przez API i liczy znaki Unicode po usunięciu skrajnych białych znaków.
  Formularz pokazuje osobne pola **Treść lub opis**, **Obrazy** i **Film**.
  Do jednego kawałka możesz dodać do 10 obrazów i jeden film, z opisem lub bez
  niego. W edycji możesz dopisywać i usuwać pojedyncze obrazy, nie zmieniając filmu.
  Film musi mieć mniej niż 100 MiB. Jeśli plik zmienił się po wybraniu,
  poczekaj na zakończenie zapisu pliku i wybierz go ponownie bez zamykania formularza.
  W kolumnie **Akcje** ikona oka otwiera podgląd także bez załączników, ołówek
  otwiera edycję, a przekreślone kółko dezaktywuje aktywny kawałek po potwierdzeniu.
  Podczas podglądu, edycji lub dodawania lista i filtry są ukryte. Po zamknięciu
  podglądu albo anulowaniu formularza wracają z zachowanymi filtrami.
  Po najechaniu na każdą ikonę pojawia się opis akcji.
  Jeśli są zdjęcia, przewijaj galerię w poziomie albo użyj
  przycisków **Poprzedni obraz** i **Następny obraz**.
  Kliknij zdjęcie, aby otworzyć powiększoną galerię. Przewijaj w poziomie,
  użyj przycisków lub strzałek na klawiaturze. **Esc** zamyka powiększenie
  i wraca do ostatnio oglądanego zdjęcia.
  Film zajmuje całą dostępną szerokość panelu podglądu, zachowując swoje proporcje.
  Przyciski pobierania są w tym samym panelu.
  Dezaktywowany kawałek pozostaje w bazie; można go ponownie aktywować w edycji.
- Administrator może użyć ikony kosza w kolumnie **Akcje**, aby po potwierdzeniu
  trwale usunąć kawałek, jego załączniki i historię zmian. Może też tworzyć
  i edytować konta użytkowników oraz dodawać, edytować i usuwać kategorie
  na karcie **Kategorie**. Kategorii przypisanej do kawałka nie można usunąć.
  Uprawnienia są sprawdzane przez API.
