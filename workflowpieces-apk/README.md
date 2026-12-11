# WorkFlowPieces – klient WWW

Klient AngularJS 1.x do [WorkFlowPieces REST API](../workflowpieces-api/README.md).
AngularJS 1.x nie jest już wspierany. Ten klient ma służyć jako lokalny przykład,
nie do wdrożenia produkcyjnego.

## Uruchomienie

Wymagany Node.js 20 lub 22+. Najpierw uruchom PostgreSQL i backend z katalogu
[workflowpieces-api](../workflowpieces-api). Domyślnie klient łączy się z backendem
na porcie `3000`.

```bash
/home/cinqu/PROJECTS/WorkFlowPieces
```
_____________________________________________________________________________
W katalogu API:
```bash
docker compose up -d
npm ci
PORT=3002 npm start
```
lub
```bash
sudo docker-compose up -d && npm ci && PORT=3002 npm start
```

lub W TLE (trybie tło – uruchomienie w tle)
```bash
sudo docker-compose up -d && npm ci && {
  nohup env PORT=3002 node src/server.js >> api-background.log 2>&1 &
  echo "PID API: $!"
}
```

Do namierzenia tego procesu PID użyj polecenia:
```bash
ss -ltnp 'sport = :3002'
```
i ubicia
```bash
kill <PID>
```


_____________________________________________________________________________
W katalogu klienta:

```bash
npm ci && API_PROXY_TARGET=http://127.0.0.1:3002 npm run dev
```

lub w tle (tryb tła – uruchomienie w tle)
```bash
npm ci && {
  nohup env API_PROXY_TARGET=http://127.0.0.1:3002 ./node_modules/.bin/vite >> frontend.log 2>&1 &
  echo "PID frontendu: $!"
}
```
Do namierzenia tego procesu PID użyj polecenia:
```bash
ss -ltnp 'sport = :4200'
```
i ubicia
```bash
kill <PID>
```

_____________________________________________________________________________
Vite przekazuje żądania `/api` do backendu, więc klient nie potrzebuje danych
logowania do PostgreSQL ani zmian w CORS. `npm test` sprawdza obsługę sesji.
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
