import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

let Controller;
const angular = {
  module() {
    return {
      factory() { return this; },
      controller(_name, definition) { Controller = definition.at(-1); return this; },
      directive() { return this; },
    };
  },
  bootstrap() {},
};

const server = await createServer({
  configFile: false,
  root: fileURLToPath(new URL('..', import.meta.url)),
  server: { middlewareMode: true },
  ssr: { noExternal: ['angular'] },
  optimizeDeps: { noDiscovery: true, include: [] },
  plugins: [{
    name: 'stub-angular-for-controller-test',
    enforce: 'pre',
    resolveId(id) { if (id === 'angular/angular.js') return '\0test-angular'; },
    load(id) { if (id === '\0test-angular') return ''; },
  }],
});
const previousWindow = globalThis.window;
const previousDocument = globalThis.document;
try {
  globalThis.window = { angular };
  globalThis.document = {};
  await server.ssrLoadModule('/src/main.js');
} finally {
  if (previousWindow === undefined) delete globalThis.window;
  else globalThis.window = previousWindow;
  if (previousDocument === undefined) delete globalThis.document;
  else globalThis.document = previousDocument;
  await server.close();
}

function createController() {
  const requests = [];
  let handler = () => Promise.resolve({ data: [], page: 1, limit: 20, total: 0, maxNameLength: 254 });
  const api = {
    login: () => Promise.resolve({ username: 'test', role: 'user' }),
    hasSession: () => true,
    request(method, path, options) {
      if (path === '/categories') return Promise.resolve([{ id: '1', nazwa: 'Kategoria' }]);
      assert.equal(method, 'GET');
      assert.equal(path, '/pieces');
      requests.push(options.params);
      return handler(options.params);
    },
  };
  const timers = new Set();
  function timeout(callback, delay) {
    assert.equal(delay, 250);
    const timer = { callback };
    timers.add(timer);
    return timer;
  }
  timeout.cancel = (timer) => timers.delete(timer);
  const controller = new Controller(api, Promise, { $watch() {} }, {
    document: { getElementById: () => null },
  }, timeout);
  return {
    controller,
    requests,
    setHandler(value) { handler = value; },
    flushTimer() {
      assert.equal(timers.size, 1);
      const timer = [...timers][0];
      timers.delete(timer);
      timer.callback();
    },
  };
}

const result = (name, page = 1, total = 1) => ({
  data: [{ id: '1', nazwa: name }], page, total, limit: 20, maxNameLength: 254,
});
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('pisanie nazwy łączy szybkie zmiany w jedno wyszukiwanie', async () => {
  const fixture = createController();
  const { controller: vm, requests } = fixture;
  await vm.login();
  vm.filters.nazwa = 'S';
  vm.filterPieces(true);
  vm.filters.nazwa = 'SQL';
  vm.filterPieces(true);
  assert.equal(requests.length, 1);
  fixture.flushTimer();
  await settle();
  assert.equal(requests.length, 2);
  assert.equal(requests.at(-1).nazwa, 'SQL');
});

test('zmiana filtrów pobiera pierwszą stronę, a paginacja zachowuje filtry', async () => {
  const fixture = createController();
  const { controller: vm, requests } = fixture;
  await vm.login();
  fixture.setHandler((params) => Promise.resolve(result('Wynik', params.page, 21)));
  vm.filters.nazwa = 'SQL';
  vm.filterPieces(true);
  vm.filters.category_id = '1';
  vm.filters.aktywny = 'false';
  vm.filterPieces();
  await settle();
  assert.deepEqual(requests.at(-1), { nazwa: 'SQL', category_id: '1', aktywny: 'false', page: 1, limit: 20 });
  await vm.pageTo(2);
  assert.deepEqual(requests.at(-1), { nazwa: 'SQL', category_id: '1', aktywny: 'false', page: 2, limit: 20 });
  assert.equal(vm.pieces.page, 2);
});

test('późna odpowiedź nie nadpisuje nowszej zmiany filtra', async () => {
  const fixture = createController();
  const { controller: vm, requests } = fixture;
  await vm.login();
  let finishOld;
  fixture.setHandler((params) => params.nazwa === 'stara'
    ? new Promise((resolve) => { finishOld = resolve; })
    : Promise.resolve(result('Nowa')));
  vm.filters.nazwa = 'stara';
  vm.filterPieces(true);
  fixture.flushTimer();
  await settle();
  vm.filters.nazwa = 'nowa';
  vm.filterPieces(true);
  finishOld(result('Stara'));
  await settle();
  assert.deepEqual(vm.pieces.data, []);
  fixture.flushTimer();
  await settle();
  assert.equal(requests.at(-1).nazwa, 'nowa');
  assert.equal(vm.pieces.data[0].nazwa, 'Nowa');
});

test('zmiany podczas trwającego żądania są stosowane po jego zakończeniu', async () => {
  const fixture = createController();
  const { controller: vm, requests } = fixture;
  await vm.login();
  let finishOld;
  fixture.setHandler((params) => params.category_id === '1' && !params.aktywny
    ? new Promise((resolve) => { finishOld = resolve; })
    : Promise.resolve(result('Aktualna')));
  vm.filters.category_id = '1';
  vm.filterPieces();
  await settle();
  vm.filters.aktywny = 'true';
  vm.filterPieces();
  finishOld(result('Nieaktualna'));
  await settle();
  await settle();
  assert.deepEqual(requests.at(-1), { category_id: '1', aktywny: 'true', page: 1, limit: 20 });
  assert.equal(vm.pieces.data[0].nazwa, 'Aktualna');
});
