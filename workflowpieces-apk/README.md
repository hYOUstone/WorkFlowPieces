# WorkFlowPieces – klient WWW

Klient AngularJS 1.x do [WorkFlowPieces REST API](../workflowpieces-api/README.md).
AngularJS 1.x nie jest już wspierany. Ten klient ma służyć jako lokalny przykład,
nie do wdrożenia produkcyjnego.

## Uruchomienie

Wymagany Node.js 20 lub 22+. Najpierw uruchom PostgreSQL i backend z katalogu
[workflowpieces-api](../workflowpieces-api). Domyślnie klient łączy się z backendem
na porcie `3001` (`PORT=3001 npm run dev` w katalogu backendu).

W katalogu klienta:

```bash
npm ci
npm run dev
```

Otwórz <http://localhost:4200> i zaloguj się e-mailem oraz hasłem konta
utworzonego w API. Jeśli API działa na innym porcie, np. `3000`, uruchom klienta tak:

```bash
API_PROXY_TARGET=http://127.0.0.1:3000 npm run dev
```

Vite przekazuje żądania `/api` do backendu, więc klient nie potrzebuje danych
logowania do PostgreSQL ani zmian w CORS. `npm test` sprawdza obsługę sesji.
`npm run build` tworzy pliki statyczne w `dist/`; `npm run preview` pozwala
sprawdzić ten build lokalnie z tym samym proxy. Przy samodzielnym hostowaniu
plików statycznych host musi także przekazywać `/api` do backendu.

## Obsługa

- Logowanie, profil i wylogowanie przez `/api/auth`. Tokeny pozostają wyłącznie
  w pamięci strony; jej przeładowanie wymaga ponownego logowania. Po `401`
  klient próbuje odświeżyć sesję i ponowić żądanie raz.
- Lista kawałków z paginacją i filtrem aktywności, dodawanie, edycja oraz dezaktywacja.
  Nazwa jest widoczna na liście i wymagana przy dodawaniu oraz edycji. Formularz pokazuje limit pobrany z bazy przez API i liczy znaki Unicode po usunięciu skrajnych białych znaków.
  Formularz pokazuje osobne pola **Treść lub opis**, **Obrazy** i **Film**.
  Do jednego kawałka możesz dodać do 10 obrazów i jeden film, z opisem lub bez
  niego. W edycji możesz dopisywać i usuwać pojedyncze obrazy, nie zmieniając filmu.
  W kolumnie **Akcje** ikona oka otwiera podgląd także bez załączników, ołówek
  otwiera edycję, a przekreślone kółko dezaktywuje aktywny kawałek po potwierdzeniu.
  Po najechaniu na każdą ikonę pojawia się opis akcji.
  Jeśli są zdjęcia, przewijaj galerię w poziomie albo użyj
  przycisków **Poprzedni obraz** i **Następny obraz**.
  Kliknij zdjęcie, aby otworzyć powiększoną galerię. Przewijaj w poziomie,
  użyj przycisków lub strzałek na klawiaturze. **Esc** zamyka powiększenie
  i wraca do ostatnio oglądanego zdjęcia.
  Film i przyciski pobierania są w tym samym panelu.
  Dezaktywowany kawałek pozostaje w bazie; można go ponownie aktywować w edycji.
- Administrator może użyć ikony kosza w kolumnie **Akcje**, aby po potwierdzeniu
  trwale usunąć kawałek, jego załączniki i historię zmian. Może też tworzyć
  i edytować konta użytkowników. Uprawnienia są sprawdzane przez API.
