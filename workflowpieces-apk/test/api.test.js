import assert from 'node:assert/strict';
import test from 'node:test';
import { createApi } from '../src/api.js';

const profile = { id: '5', username: 'tester', role: 'user' };
const tokens = { accessToken: 'access-1', refreshToken: 'refresh-1' };
const credentials = { email: 'tester@example.test', password: 'test-only-password' };
const session = [tokens, profile];
const unauthorized = { status: 401, data: { error: 'Token nieważny' } };

function mockApi(...responses) {
  const calls = [];
  const http = (request) => {
    const index = calls.push(request) - 1;
    assert.ok(index < responses.length, 'Nieplanowane żądanie HTTP');
    const response = responses[index];
    return response?.status >= 400 ? Promise.reject(response) : Promise.resolve({ data: response });
  };
  return { calls, api: createApi(http, Promise) };
}

test('logowanie i odczyt profilu, a przy wylogowaniu lokalne usunięcie sesji nawet po błędzie API', async () => {
  const { api, calls } = mockApi(...session, { status: 500, data: { error: 'Błąd API' } });
  assert.deepEqual(await api.login(credentials), profile);
  assert.deepEqual(calls[0], { method: 'POST', url: '/api/auth/login', headers: {}, data: credentials, params: undefined });
  assert.equal(calls[1].url, '/api/auth/me');
  assert.equal(calls[1].headers.Authorization, 'Bearer access-1');
  await assert.rejects(api.logout(), { message: 'Błąd API' });
  assert.deepEqual(calls[2].data, { refreshToken: 'refresh-1' });
  assert.equal(api.hasSession(), false);
  await assert.rejects(api.request('GET', '/pieces'), /Brak sesji/);
  assert.equal(calls.length, 3);
});

test('401 odświeża tokeny i ponawia to samo żądanie tylko z nowym tokenem', async () => {
  const rotated = { accessToken: 'access-2', refreshToken: 'refresh-2' };
  const result = { data: [], page: 2, limit: 20, total: 35 };
  const params = { page: 2, limit: 20, aktywny: 'false' };
  const { api, calls } = mockApi(...session, unauthorized, rotated, result, undefined);

  await api.login(credentials);
  assert.deepEqual(await api.request('GET', '/pieces', { params }), result);
  assert.equal(calls[3].url, '/api/auth/refresh');
  assert.deepEqual(calls[3].data, { refreshToken: 'refresh-1' });
  assert.deepEqual(calls[4], { ...calls[2], headers: { Authorization: 'Bearer access-2' } });
  await api.logout();
  assert.deepEqual(calls[5].data, { refreshToken: 'refresh-2' });
});

test('odrzucony refresh kończy sesję bez ponowienia chronionego żądania', async () => {
  const { api, calls } = mockApi(...session, unauthorized, unauthorized);
  await api.login(credentials);
  await assert.rejects(api.request('GET', '/pieces'), /Sesja wygasła/);
  assert.equal(api.hasSession(), false);
  assert.equal(calls.length, 4);
});

test('przesyła formularz z obrazami i filmem oraz pobiera załącznik z autoryzacją', async () => {
  const data = new FormData();
  data.set('nazwa', 'Przykładowe załączniki');
  const file = new Blob(['image bytes'], { type: 'image/png' });
  data.append('obraz', file, 'obraz.png');
  data.append('obraz', file, 'drugi.png');
  data.set('film', new Blob(['video bytes'], { type: 'video/mp4' }), 'film.mp4');
  const { api, calls } = mockApi(...session, { id: '1' }, file);

  await api.login(credentials);
  assert.deepEqual(await api.request('POST', '/pieces', { data }), { id: '1' });
  assert.equal(calls[2].data, data);
  assert.deepEqual(calls[2].headers, { Authorization: 'Bearer access-1', 'Content-Type': undefined });
  assert.equal(await api.request('GET', '/pieces/1/file/2', { responseType: 'blob' }), file);
  assert.equal(calls[3].responseType, 'blob');
  assert.equal(calls[3].headers.Authorization, 'Bearer access-1');
});
