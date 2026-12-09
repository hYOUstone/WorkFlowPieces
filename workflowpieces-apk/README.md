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
  Nazwa jest widoczna na liście i wymagana przy dodawaniu oraz edycji (maks. 100 znaków).
  Formularz zawsze pokazuje trzy osobne pola: **Treść lub opis**, **Obraz** i **Film**.
  Możesz zapisać obraz i film razem, z opisem lub bez niego. Wystarczy też sam tekst
  lub jeden załącznik. Każdy załącznik można podmienić albo usunąć niezależnie.
  W kolumnie **Akcje** wybierz **Podgląd**, aby otworzyć zapisane załączniki
  w jednym panelu. Możesz pobrać każdy plik osobno.
  Dezaktywowany kawałek pozostaje w bazie; można go ponownie aktywować w edycji.
- Administrator może dodatkowo przeglądać historię zmian kawałka oraz tworzyć
  i edytować konta użytkowników. Uprawnienia są sprawdzane przez API.
