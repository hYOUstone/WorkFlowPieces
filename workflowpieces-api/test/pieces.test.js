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
const imagePart = ['obraz', png, 'image/png', 'żółć.png'];
const videoPart = ['film', mp4Header, 'video/mp4', 'film.mp4'];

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

  function media(fields, ...files) {
    const form = new FormData();
    for (const [field, value] of Object.entries(fields)) form.set(field, value);
    for (const [field, bytes, mime, filename] of files) {
      form.append(field, new Blob([bytes], { type: mime }), filename);
    }
    return form;
  }

  await t.test('waliduje i zachowuje nazwę oraz tekst', async () => {
    const fields = { kawalek: 'SELECT 1', aktywny: false };
    const nazwa = 'N'.repeat(100);
    for (const invalid of [undefined, ' \t ', `${nazwa}N`]) {
      const response = await request('POST', '', { ...fields, nazwa: invalid });
      assert.equal(response.status, 400);
      assert.ok(response.data.error.fieldErrors.nazwa.length);
    }
    assert.equal((await request('POST', '', { ...fields, nazwa, typ: 'tekstowy' })).status, 400);
    assert.equal((await request('POST', '', { nazwa })).status, 400);

    const created = await request('POST', '', { ...fields, nazwa: ` ${nazwa} ` });
    assert.equal(created.status, 201);
    assert.equal(created.data.nazwa, nazwa);
    assert.deepEqual(created.data.pliki, {});
    assert.equal(Object.hasOwn(created.data, 'typ'), false);
    const path = `/${created.data.id}`;

    const invalidEdit = await request('PATCH', path, { nazwa: '   ' });
    assert.equal(invalidEdit.status, 400);
    assert.ok(invalidEdit.data.error.fieldErrors.nazwa.length);
    assert.equal((await request('PATCH', path, { kawalek: '' })).status, 400);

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

  await t.test('schema.sql zachowuje starsze dane i odblokowuje drugi załącznik', async (t) => {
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
      ALTER TABLE pieces DROP COLUMN nazwa, ALTER COLUMN kawalek SET NOT NULL, ADD COLUMN typ VARCHAR(100) NOT NULL;
      INSERT INTO users(username,email,password_hash) VALUES ('tester','tester@example.test','unused');
      INSERT INTO pieces(kawalek,typ,uzytkownik_modyfikujacy) VALUES
        ('SELECT 1','sql',1), ('Poprzednia treść','filmowy',1);
    `);

    await client.query(script);
    const { rows } = await client.query('SELECT id,nazwa,kawalek FROM pieces ORDER BY id');
    assert.deepEqual(rows, [
      { id: '1', nazwa: 'Kawałek #1', kawalek: 'SELECT 1' },
      { id: '2', nazwa: 'Kawałek #2', kawalek: 'Poprzednia treść' },
    ]);
    await client.query(`
      UPDATE pieces SET nazwa='Własna nazwa' WHERE id=1;
      ALTER TABLE pieces ADD COLUMN typ VARCHAR(100) NOT NULL DEFAULT 'tekstowy';
      ALTER TABLE pieces ALTER COLUMN typ DROP DEFAULT,
        ADD CONSTRAINT pieces_content_type_check CHECK (
          (typ = 'tekstowy' AND kawalek IS NOT NULL) OR typ IN ('obrazkowy', 'filmowy')
        );
      CREATE INDEX pieces_type_idx ON pieces(typ);
      INSERT INTO pieces(nazwa,kawalek,typ,uzytkownik_modyfikujacy) VALUES ('Film','Opis filmu','filmowy',1);
      DROP TABLE files;
      CREATE TABLE files (
        piece_id BIGINT PRIMARY KEY REFERENCES pieces(id) ON DELETE CASCADE,
        path TEXT NOT NULL UNIQUE,
        nazwa TEXT NOT NULL,
        mime_type TEXT NOT NULL
      );
      INSERT INTO files(piece_id,path,nazwa,mime_type) VALUES (1,'obraz.png','Obraz.png','image/png');
      INSERT INTO files(piece_id,path,nazwa,mime_type) SELECT id,'film.mp4','Film.mp4','video/mp4' FROM pieces WHERE nazwa='Film';
    `);

    await client.query(script);
    await client.query("INSERT INTO files(piece_id,path,nazwa,mime_type) SELECT id,'kadr.png','Kadr.png','image/png' FROM pieces WHERE nazwa='Film'");
    await client.query(script);
    assert.equal((await client.query('SELECT to_regclass($1) AS idx', ['pieces_type_idx'])).rows[0].idx, null);
    assert.equal(Object.hasOwn((await client.query('SELECT * FROM pieces WHERE id=1')).rows[0], 'typ'), false);
    assert.equal((await client.query('SELECT nazwa FROM pieces WHERE id=1')).rows[0].nazwa, 'Własna nazwa');
    const savedFiles = await client.query(`
      SELECT p.nazwa,p.kawalek,f.rodzaj,f.path,f.nazwa AS filename,f.mime_type
      FROM pieces p JOIN files f ON f.piece_id=p.id ORDER BY p.id,f.rodzaj
    `);
    assert.deepEqual(savedFiles.rows, [
      { nazwa: 'Własna nazwa', kawalek: 'SELECT 1', rodzaj: 'obraz', path: 'obraz.png', filename: 'Obraz.png', mime_type: 'image/png' },
      { nazwa: 'Film', kawalek: 'Opis filmu', rodzaj: 'film', path: 'film.mp4', filename: 'Film.mp4', mime_type: 'video/mp4' },
      { nazwa: 'Film', kawalek: 'Opis filmu', rodzaj: 'obraz', path: 'kadr.png', filename: 'Kadr.png', mime_type: 'image/png' },
    ]);
  });

  await t.test('odrzuca dwa pliki jednego rodzaju i sprząta po błędnym drugim załączniku', async () => {
    const fields = { nazwa: 'Próba', kawalek: 'Opis' };
    const duplicates = await request('POST', '', media(fields, imagePart, imagePart));
    assert.equal(duplicates.status, 400);
    const wrongFilm = await request('POST', '', media(fields, imagePart, ['film', png, 'video/mp4', 'film.mp4']));
    assert.equal(wrongFilm.status, 400);
    assert.match(wrongFilm.data.error, /Wybierz film/);
    assert.deepEqual(await readdir(uploads), ['.incoming']);
    assert.deepEqual(await readdir(join(uploads, '.incoming')), []);
  });

  await t.test('zapisuje obraz i film naraz, a następnie edytuje je niezależnie', async () => {
    const created = await request('POST', '', media({
      nazwa: 'Obraz i film', aktywny: false,
    }, imagePart, videoPart));
    assert.equal(created.status, 201);
    const { id, pliki } = created.data;
    const path = `/${id}`;
    assert.equal(created.data.kawalek, null);
    assert.equal(created.data.aktywny, false);
    assert.equal(pliki.obraz.nazwa, 'żółć.png');
    assert.equal(pliki.obraz.mime_type, 'image/png');
    assert.equal(pliki.film.mime_type, 'video/mp4');
    assert.deepEqual((await request('GET', path)).data.pliki, pliki);
    const list = await request('GET', '?aktywny=false');
    assert.equal(list.status, 200);
    assert.deepEqual(list.data.data.filter((piece) => piece.id === id).map((piece) => piece.pliki), [pliki]);
    assert.equal((await request('GET', `${path}/file/obraz`, undefined, {})).status, 401);
    const image = await request('GET', `${path}/file/obraz`);
    assert.equal(image.mime, 'image/png');
    assert.deepEqual(image.data, png);
    const video = await request('GET', `${path}/file/film`);
    assert.equal(video.mime, 'video/mp4');
    assert.deepEqual(video.data, mp4Header);

    const edited = await request('PATCH', path, { kawalek: 'Nowy opis' });
    assert.equal(edited.status, 200);
    assert.equal(edited.data.kawalek, 'Nowy opis');
    assert.deepEqual(edited.data.pliki, pliki);
    const newImage = ['obraz', png, 'image/png', 'nowy.png'];
    const conflicting = await request('PATCH', path, media({ usun_obraz: true }, newImage));
    assert.equal(conflicting.status, 400);
    const replaced = await request('PATCH', path, media({}, newImage));
    assert.equal(replaced.status, 200);
    assert.equal(replaced.data.pliki.obraz.nazwa, 'nowy.png');
    assert.deepEqual(replaced.data.pliki.film, pliki.film);
    await assert.rejects(readFile(join(uploads, pliki.obraz.path)), { code: 'ENOENT' });
    const history = await request('GET', `${path}/history`);
    assert.deepEqual(history.data[0].previous_value.pliki, pliki);

    const filmOnly = await request('PATCH', path, media({ usun_obraz: true, kawalek: '' }, ['film', mp4Header, 'video/mp4', 'nowy.mp4']));
    assert.equal(filmOnly.status, 200);
    assert.equal(filmOnly.data.kawalek, null);
    assert.deepEqual(Object.keys(filmOnly.data.pliki), ['film']);
    assert.equal(filmOnly.data.pliki.film.nazwa, 'nowy.mp4');
    assert.equal((await request('GET', `${path}/file/obraz`)).status, 404);
    assert.equal((await request('PATCH', path, { usun_film: true })).status, 400);
    assert.deepEqual((await request('GET', path)).data.pliki, filmOnly.data.pliki);

    const text = await request('PATCH', path, { usun_film: true, kawalek: 'Treść zamiast filmu' });
    assert.equal(text.status, 200);
    assert.deepEqual(text.data.pliki, {});
    assert.equal(text.data.kawalek, 'Treść zamiast filmu');
    assert.equal((await request('GET', `${path}/file/film`)).status, 404);
    assert.deepEqual(await readdir(uploads), ['.incoming']);
    assert.deepEqual(await readdir(join(uploads, '.incoming')), []);
  });
});
