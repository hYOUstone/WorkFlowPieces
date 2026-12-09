import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import express from 'express';
import pg from 'pg';

const databaseUrl = process.env.TEST_DATABASE_URL;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgAB48dS8gAAAABJRU5ErkJggg==', 'base64');
const mp4Header = Buffer.from('00000018667479706d703432000000006d70343269736f6d', 'hex');

test('kawałki w API i PostgreSQL', {
  skip: !databaseUrl && 'Ustaw TEST_DATABASE_URL, aby uruchomić test z PostgreSQL.',
}, async (t) => {
  const schema = `pieces_test_${randomBytes(8).toString('hex')}`;
  const url = new URL(databaseUrl);
  url.searchParams.set('options', `-csearch_path=${schema}`);
  process.env.DATABASE_URL = url.href;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  const uploads = await mkdtemp(join(tmpdir(), 'workflowpieces-uploads-'));
  process.env.UPLOAD_DIR = uploads;
  t.after(() => rm(uploads, { recursive: true, force: true }));
  const { pool, query } = await import('../src/db.js');
  const { default: pieces } = await import('../src/routes/pieces.js');
  const { accessToken } = await import('../src/utils/tokens.js');

  let createdSchema = false;
  t.after(async () => {
    try {
      if (createdSchema) await query(`DROP SCHEMA ${schema} CASCADE`);
    } finally {
      await pool.end();
    }
  });
  await query(`CREATE SCHEMA ${schema}`);
  createdSchema = true;
  const script = await readFile(new URL('../sql/schema.sql', import.meta.url), 'utf8');
  await query(script);
  const { rows: [user] } = await query(
    'INSERT INTO users(username,email,password_hash,role) VALUES($1,$2,$3,$4) RETURNING id,role',
    ['tester', 'tester@example.test', 'unused', 'admin'],
  );

  const app = express();
  app.use('/pieces', express.json(), pieces);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/pieces`;
  const auth = { Authorization: `Bearer ${accessToken(user)}` };
  async function request(method, path, body, headers = auth) {
    const options = { method, headers, body };
    if (body && !(body instanceof FormData)) {
      options.body = JSON.stringify(body);
      options.headers = { ...headers, 'Content-Type': 'application/json' };
    }
    const response = await fetch(`${base}${path}`, options);
    const mime = response.headers.get('Content-Type');
    const data = mime?.startsWith('application/json') ? await response.json() : Buffer.from(await response.arrayBuffer());
    return { status: response.status, data, mime };
  }

  function media(fields, bytes, mime, filename) {
    const form = new FormData();
    for (const [field, value] of Object.entries(fields)) form.set(field, value);
    if (bytes) form.set('plik', new Blob([bytes], { type: mime }), filename);
    return form;
  }

  await t.test('waliduje i zachowuje nazwę oraz tekst', async () => {
    const fields = { kawalek: 'SELECT 1', typ: 'tekstowy', aktywny: false };
    const nazwa = 'N'.repeat(100);
    for (const invalid of [undefined, ' \t ', `${nazwa}N`]) {
      const response = await request('POST', '', { ...fields, nazwa: invalid });
      assert.equal(response.status, 400);
      assert.ok(response.data.error.fieldErrors.nazwa.length);
    }
    const invalidType = await request('POST', '', { ...fields, nazwa, typ: 'sql' });
    assert.equal(invalidType.status, 400);
    assert.equal((await request('POST', '', { nazwa, typ: 'tekstowy' })).status, 400);

    const created = await request('POST', '', { ...fields, nazwa: ` ${nazwa} ` });
    assert.equal(created.status, 201);
    assert.equal(created.data.nazwa, nazwa);
    assert.equal(created.data.plik, null);
    const path = `/${created.data.id}`;

    const invalidEdit = await request('PATCH', path, { nazwa: '   ' });
    assert.equal(invalidEdit.status, 400);
    assert.ok(invalidEdit.data.error.fieldErrors.nazwa.length);

    const renamed = await request('PATCH', path, { nazwa: ' Nowa nazwa ' });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.data.nazwa, 'Nowa nazwa');
    for (const [field, value] of Object.entries(fields)) assert.equal(renamed.data[field], value);

    const edited = await request('PUT', path, { kawalek: 'SELECT 2' });
    assert.equal(edited.status, 200);
    const saved = await request('GET', path);
    assert.equal(saved.data.nazwa, 'Nowa nazwa');
    assert.equal(saved.data.kawalek, 'SELECT 2');
    const history = await request('GET', `${path}/history`);
    assert.ok(history.data.some((entry) => entry.previous_value.nazwa === nazwa));
  });

  await t.test('schema.sql aktualizuje starszą bazę i zachowuje pliki przy ponownym wdrożeniu', async (t) => {
    const schema = `pieces_legacy_${randomBytes(8).toString('hex')}`;
    const url = new URL(databaseUrl);
    url.searchParams.set('options', `-csearch_path=${schema}`);
    const client = new pg.Client({ connectionString: url.href });
    await client.connect();
    t.after(async () => {
      try {
        await client.query(`ROLLBACK; DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      } finally {
        await client.end();
      }
    });

    await client.query(`CREATE SCHEMA ${schema}`);
    await client.query(script);
    await client.query(`
      DROP TABLE files;
      ALTER TABLE pieces DROP CONSTRAINT pieces_content_check, DROP COLUMN nazwa, ALTER COLUMN kawalek SET NOT NULL;
      INSERT INTO users(username,email,password_hash) VALUES ('tester','tester@example.test','unused');
      INSERT INTO pieces(kawalek,typ,uzytkownik_modyfikujacy) VALUES
        ('SELECT 1','sql',1), ('Poprzednia treść','filmowy',1);
    `);

    await client.query(script);
    const { rows } = await client.query('SELECT id,nazwa,kawalek,typ FROM pieces ORDER BY id');
    assert.deepEqual(rows, [
      { id: '1', nazwa: 'Kawałek #1', kawalek: 'SELECT 1', typ: 'tekstowy' },
      { id: '2', nazwa: 'Kawałek #2', kawalek: 'Poprzednia treść', typ: 'tekstowy' },
    ]);
    await client.query(`
      UPDATE pieces SET nazwa='Własna nazwa' WHERE id=1;
      INSERT INTO pieces(nazwa,typ,uzytkownik_modyfikujacy) VALUES ('Film','filmowy',1);
      INSERT INTO files(piece_id,path,nazwa,mime_type) SELECT id,'film.mp4','Film.mp4','video/mp4' FROM pieces WHERE nazwa='Film';
    `);

    await client.query(script);
    assert.equal((await client.query('SELECT nazwa FROM pieces WHERE id=1')).rows[0].nazwa, 'Własna nazwa');
    assert.deepEqual((await client.query('SELECT p.typ,f.path FROM pieces p JOIN files f ON f.piece_id=p.id')).rows, [
      { typ: 'filmowy', path: 'film.mp4' },
    ]);
  });

  await t.test('wymaga właściwego pliku dla typu i sprząta po odrzuceniu', async () => {
    const fields = { nazwa: 'Próba', typ: 'filmowy' };
    assert.equal((await request('POST', '', media(fields))).status, 400);
    assert.equal((await request('POST', '', media(fields, png, 'video/mp4', 'film.mp4'))).status, 400);
    assert.equal((await request('POST', '', media({ ...fields, typ: 'tekstowy', kawalek: 'tekst' }, png, 'image/png', 'obraz.png'))).status, 400);
    assert.deepEqual(await readdir(uploads), ['.incoming']);
    assert.deepEqual(await readdir(join(uploads, '.incoming')), []);
  });

  await t.test('zapisuje oba rodzaje plików i obsługuje podmianę oraz powrót do tekstu', async () => {
    const created = await request('POST', '', media({ nazwa: 'Obraz', typ: 'obrazkowy', aktywny: false }, png, 'image/png', 'żółć.png'));
    assert.equal(created.status, 201);
    const { id, plik } = created.data;
    const path = `/${id}`;
    assert.equal(created.data.kawalek, null);
    assert.equal(created.data.aktywny, false);
    assert.equal(plik.nazwa, 'żółć.png');
    assert.equal(plik.mime_type, 'image/png');
    assert.deepEqual(await readFile(join(uploads, plik.path)), png);
    const list = await request('GET', '?typ=obrazkowy');
    assert.equal(list.status, 200);
    assert.deepEqual(list.data.data.map((piece) => piece.plik), [plik]);
    assert.equal((await request('GET', `${path}/file`, undefined, {})).status, 401);
    const image = await request('GET', `${path}/file`);
    assert.equal(image.mime, 'image/png');
    assert.deepEqual(image.data, png);

    const renamed = await request('PATCH', path, { nazwa: 'Nowa nazwa obrazu' });
    assert.equal(renamed.status, 200);
    assert.deepEqual(renamed.data.plik, plik);
    assert.equal((await request('PATCH', path, { typ: 'filmowy' })).status, 400);
    const replaced = await request('PATCH', path, media({ typ: 'filmowy' }, mp4Header, 'video/mp4', 'film.mp4'));
    assert.equal(replaced.status, 200);
    assert.equal(replaced.data.plik.mime_type, 'video/mp4');
    const video = await request('GET', `${path}/file`);
    assert.equal(video.mime, 'video/mp4');
    assert.deepEqual(video.data, mp4Header);
    assert.deepEqual(await readFile(join(uploads, replaced.data.plik.path)), mp4Header);
    await assert.rejects(readFile(join(uploads, plik.path)), { code: 'ENOENT' });
    const history = await request('GET', `${path}/history`);
    assert.ok(history.data.some((entry) => entry.previous_value.plik?.path === plik.path));

    const text = await request('PATCH', path, { typ: 'tekstowy', kawalek: 'Treść zamiast filmu' });
    assert.equal(text.status, 200);
    assert.equal(text.data.plik, null);
    assert.equal(text.data.kawalek, 'Treść zamiast filmu');
    assert.equal((await request('GET', `${path}/file`)).status, 404);
    assert.deepEqual(await readdir(uploads), ['.incoming']);
  });
});
