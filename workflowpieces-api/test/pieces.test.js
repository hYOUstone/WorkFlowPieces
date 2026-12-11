import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, readFile, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import express from 'express';
import pg from 'pg';

const databaseUrl = process.env.TEST_DATABASE_URL;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgAB48dS8gAAAABJRU5ErkJggg==', 'base64');
const otherPng = Buffer.concat([png, Buffer.from([1])]);
const mp4Header = Buffer.from('00000018667479706d703432000000006d70343269736f6d', 'hex');
const imagePart = ['obraz', png, 'image/png', 'żółć.png'];
const secondImage = ['obraz', otherPng, 'image/png', 'drugi.png'];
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
  const { default: categories } = await import('../src/routes/categories.js');
  const { default: tags } = await import('../src/routes/tags.js');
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
  const { rows: [category] } = await query("INSERT INTO categories(nazwa) VALUES ('Testowa') RETURNING id");

  const app = express();
  app.use('/pieces', express.json(), pieces);
  app.use('/categories', express.json(), categories);
  app.use('/tags', express.json(), tags);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = { Authorization: `Bearer ${accessToken(user)}` };
  async function requestAt(route, method, path, body, headers = auth) {
    const options = { method, headers, body };
    if (body && !(body instanceof FormData)) {
      options.body = JSON.stringify(body);
      options.headers = { ...headers, 'Content-Type': 'application/json' };
    }
    const response = await fetch(`${base}${route}${path}`, options);
    const mime = response.headers.get('Content-Type');
    const data = mime?.startsWith('application/json') ? await response.json() : Buffer.from(await response.arrayBuffer());
    return { status: response.status, data, mime };
  }

  function request(method, path, body, headers = auth) {
    if (method === 'POST' && body instanceof FormData && !body.has('category_id')) body.set('category_id', category.id);
    else if (method === 'POST' && body && !(body instanceof FormData) && !Object.hasOwn(body, 'category_id')) {
      body = { ...body, category_id: category.id };
    }
    return requestAt('/pieces', method, path, body, headers);
  }
  const categoryRequest = (method, path, body, headers = auth) => requestAt('/categories', method, path, body, headers);
  const tagRequest = (method, path, body, headers = auth) => requestAt('/tags', method, path, body, headers);

  function media(fields, ...files) {
    const form = new FormData();
    for (const [field, value] of Object.entries(fields)) {
      for (const part of Array.isArray(value) ? value : [value]) form.append(field, part);
    }
    for (const [field, bytes, mime, filename] of files) {
      form.append(field, new Blob([bytes], { type: mime }), filename);
    }
    return form;
  }

  const { rows: [{ max_length: maxNameLength }] } = await query(`
    SELECT character_maximum_length AS max_length FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'pieces' AND column_name = 'nazwa'
  `);

  await t.test('zarządza kategoriami i wymaga poprawnej kategorii kawałka', async () => {
    const { rows: [member] } = await query(
      'INSERT INTO users(username,email,password_hash) VALUES($1,$2,$3) RETURNING id,role',
      ['category-member', 'category-member@example.test', 'unused'],
    );
    const memberAuth = { Authorization: `Bearer ${accessToken(member)}` };
    assert.equal((await categoryRequest('GET', '', undefined, {})).status, 401);
    assert.equal((await categoryRequest('GET', '', undefined, memberAuth)).status, 200);
    assert.equal((await categoryRequest('POST', '', { nazwa: 'Nowa' }, memberAuth)).status, 403);
    assert.equal((await categoryRequest('POST', '', { nazwa: '   ' })).status, 400);
    const created = await categoryRequest('POST', '', { nazwa: ' Nowa ' });
    assert.equal(created.status, 201);
    assert.equal(created.data.nazwa, 'Nowa');
    assert.equal((await categoryRequest('POST', '', { nazwa: 'Nowa' })).status, 409);
    assert.equal((await categoryRequest('PATCH', `/${created.data.id}`, { nazwa: 'Zmiana' }, memberAuth)).status, 403);
    assert.equal((await categoryRequest('PATCH', `/${created.data.id}`, { nazwa: 'Zmiana' })).data.nazwa, 'Zmiana');
    assert.equal((await requestAt('/pieces', 'POST', '', { nazwa: 'Brak', kawalek: 'Treść' })).status, 400);
    assert.equal((await request('POST', '', { nazwa: 'Błędna', kawalek: 'Treść', category_id: '99999999' })).status, 400);
    const piece = await request('POST', '', { nazwa: 'Kategoria', kawalek: 'Treść', category_id: created.data.id });
    assert.equal(piece.status, 201);
    assert.equal(piece.data.category_id, created.data.id);
    assert.equal((await request('GET', `/${piece.data.id}`)).data.category_id, created.data.id);
    assert.equal((await request('GET', '')).data.data.find(item => item.id === piece.data.id).kategoria, 'Zmiana');
    assert.equal((await categoryRequest('DELETE', `/${created.data.id}`, undefined, memberAuth)).status, 403);
    assert.equal((await categoryRequest('DELETE', `/${created.data.id}`)).status, 409);
    assert.equal((await request('PATCH', `/${piece.data.id}`, { category_id: null })).status, 400);
    assert.equal((await request('PATCH', `/${piece.data.id}`, { category_id: '99999999' })).status, 400);
    const changed = await request('PATCH', `/${piece.data.id}`, media({ category_id: category.id }, imagePart));
    assert.equal(changed.status, 200);
    assert.equal(changed.data.category_id, category.id);
    assert.equal((await request('GET', `/${piece.data.id}/history`)).data[0].previous_value.category_id, created.data.id);
    assert.equal((await categoryRequest('DELETE', `/${created.data.id}`)).status, 204);
    assert.equal((await categoryRequest('DELETE', `/${created.data.id}`)).status, 404);
    assert.equal((await request('DELETE', `/${piece.data.id}/permanent`)).status, 204);
  });

  await t.test('odczytuje aktualny limit nazwy z kolumny', async () => {
    const narrowerLimit = maxNameLength - 1;
    await query(`ALTER TABLE pieces ALTER COLUMN nazwa TYPE VARCHAR(${narrowerLimit})`);
    try {
      const list = await request('GET', '');
      assert.equal(list.status, 200);
      assert.equal(list.data.maxNameLength, narrowerLimit);
      const rejected = await request('POST', '', { nazwa: 'N'.repeat(maxNameLength), kawalek: 'Treść' });
      assert.equal(rejected.status, 400);
      assert.ok(rejected.data.error.fieldErrors.nazwa.length);
    } finally {
      await query(`ALTER TABLE pieces ALTER COLUMN nazwa TYPE VARCHAR(${maxNameLength})`);
    }
  });

  await t.test('waliduje i zachowuje nazwę oraz tekst', async () => {
    const fields = { kawalek: 'SELECT 1', aktywny: false };
    const nazwa = '\u{1F642}'.repeat(maxNameLength);
    for (const invalid of [undefined, ' \t ', 'N'.repeat(maxNameLength + 1), `${nazwa}N`]) {
      const response = await request('POST', '', { ...fields, nazwa: invalid });
      assert.equal(response.status, 400);
      assert.ok(response.data.error.fieldErrors.nazwa.length);
    }
    assert.equal((await request('POST', '', { ...fields, nazwa, typ: 'tekstowy' })).status, 400);
    assert.equal((await request('POST', '', { nazwa })).status, 400);

    const created = await request('POST', '', { ...fields, nazwa: ` ${nazwa} ` });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.nazwa, nazwa);
    assert.deepEqual(created.data.pliki, { obrazy: [], film: null });
    assert.equal(Object.hasOwn(created.data, 'typ'), false);
    const path = `/${created.data.id}`;

    const invalidEdit = await request('PATCH', path, { nazwa: '   ' });
    assert.equal(invalidEdit.status, 400);
    assert.ok(invalidEdit.data.error.fieldErrors.nazwa.length);
    assert.equal((await request('PATCH', path, { kawalek: '' })).status, 400);

    const newName = `N${nazwa.slice(2)}`;
    const renamed = await request('PATCH', path, { nazwa: ` ${newName} ` });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.data.nazwa, newName);
    for (const [field, value] of Object.entries(fields)) assert.equal(renamed.data[field], value);
    const tooLongEdit = await request('PUT', path, { nazwa: `${newName}N` });
    assert.equal(tooLongEdit.status, 400);
    assert.ok(tooLongEdit.data.error.fieldErrors.nazwa.length);

    const edited = await request('PUT', path, { kawalek: 'SELECT 2' });
    assert.equal(edited.status, 200);
    const saved = await request('GET', path);
    assert.equal(saved.data.nazwa, newName);
    assert.equal(saved.data.kawalek, 'SELECT 2');
    const history = await request('GET', `${path}/history`);
    assert.ok(history.data.some((entry) => entry.previous_value.nazwa === nazwa));
  });

  await t.test('schema.sql zachowuje stare załączniki, dodaje galerię i nadal ogranicza film do jednego', async (t) => {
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
      ALTER TABLE pieces DROP COLUMN nazwa, DROP COLUMN category_id, ALTER COLUMN kawalek SET NOT NULL, ADD COLUMN typ VARCHAR(100) NOT NULL;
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
    assert.equal((await client.query("SELECT COUNT(*)::int AS count FROM pieces p JOIN categories c ON c.id=p.category_id WHERE c.nazwa='Bez kategorii'")).rows[0].count, 2);
    await client.query(`
      UPDATE pieces SET nazwa='Własna nazwa' WHERE id=1;
      ALTER TABLE pieces ADD COLUMN typ VARCHAR(100) NOT NULL DEFAULT 'tekstowy';
      ALTER TABLE pieces ALTER COLUMN typ DROP DEFAULT,
        ADD CONSTRAINT pieces_content_type_check CHECK (
          (typ = 'tekstowy' AND kawalek IS NOT NULL) OR typ IN ('obrazkowy', 'filmowy')
        );
      CREATE INDEX pieces_type_idx ON pieces(typ);
      INSERT INTO pieces(nazwa,kawalek,typ,uzytkownik_modyfikujacy,category_id)
        SELECT 'Film','Opis filmu','filmowy',1,id FROM categories WHERE nazwa='Bez kategorii';
      DROP TABLE files;
      CREATE TABLE files (
        piece_id BIGINT REFERENCES pieces(id) ON DELETE CASCADE,
        path TEXT NOT NULL UNIQUE,
        nazwa TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        rodzaj TEXT GENERATED ALWAYS AS (
          CASE split_part(mime_type, '/', 1) WHEN 'image' THEN 'obraz' WHEN 'video' THEN 'film' END
        ) STORED,
        CONSTRAINT files_piece_rodzaj_pkey PRIMARY KEY (piece_id, rodzaj)
      );
      INSERT INTO files(piece_id,path,nazwa,mime_type) VALUES (1,'obraz.png','Obraz.png','image/png');
      INSERT INTO files(piece_id,path,nazwa,mime_type) SELECT id,'film.mp4','Film.mp4','video/mp4' FROM pieces WHERE nazwa='Film';
      INSERT INTO files(piece_id,path,nazwa,mime_type) SELECT id,'kadr.png','Kadr.png','image/png' FROM pieces WHERE nazwa='Film';
    `);

    await client.query(script);
    const ids = await client.query('SELECT id,path FROM files ORDER BY id');
    await client.query("INSERT INTO files(piece_id,path,nazwa,mime_type) SELECT id,'nowy.png','Nowy.png','image/png' FROM pieces WHERE nazwa='Film'");
    await client.query(script);
    assert.deepEqual((await client.query('SELECT id,path FROM files ORDER BY id LIMIT 3')).rows, ids.rows);
    await assert.rejects(client.query(`
      INSERT INTO files(piece_id,path,nazwa,mime_type)
      SELECT id,'drugi.mp4','Drugi.mp4','video/mp4' FROM pieces WHERE nazwa='Film'
    `), { code: '23505' });
    assert.equal((await client.query('SELECT to_regclass($1) AS idx', ['pieces_type_idx'])).rows[0].idx, null);
    assert.equal(Object.hasOwn((await client.query('SELECT * FROM pieces WHERE id=1')).rows[0], 'typ'), false);
    assert.equal((await client.query('SELECT nazwa FROM pieces WHERE id=1')).rows[0].nazwa, 'Własna nazwa');
    const savedFiles = await client.query(`
      SELECT p.nazwa,p.kawalek,f.rodzaj,f.path,f.nazwa AS filename,f.mime_type
      FROM pieces p JOIN files f ON f.piece_id=p.id ORDER BY p.id,f.rodzaj,f.id
    `);
    assert.deepEqual(savedFiles.rows, [
      { nazwa: 'Własna nazwa', kawalek: 'SELECT 1', rodzaj: 'obraz', path: 'obraz.png', filename: 'Obraz.png', mime_type: 'image/png' },
      { nazwa: 'Film', kawalek: 'Opis filmu', rodzaj: 'film', path: 'film.mp4', filename: 'Film.mp4', mime_type: 'video/mp4' },
      { nazwa: 'Film', kawalek: 'Opis filmu', rodzaj: 'obraz', path: 'kadr.png', filename: 'Kadr.png', mime_type: 'image/png' },
      { nazwa: 'Film', kawalek: 'Opis filmu', rodzaj: 'obraz', path: 'nowy.png', filename: 'Nowy.png', mime_type: 'image/png' },
    ]);
  });

  await t.test('odrzuca drugi film i wycofuje cały zapis, jeśli którykolwiek plik jest błędny', async () => {
    const fields = { nazwa: 'Próba', kawalek: 'Opis' };
    const duplicates = await request('POST', '', media(fields, imagePart, videoPart, videoPart));
    assert.equal(duplicates.status, 400);
    const wrongFilm = await request('POST', '', media(fields, imagePart, secondImage, ['film', png, 'video/mp4', 'film.mp4']));
    assert.equal(wrongFilm.status, 400);
    assert.match(wrongFilm.data.error, /Wybierz film/);
    assert.equal((await query('SELECT id FROM pieces WHERE nazwa=$1', [fields.nazwa])).rowCount, 0);
    assert.deepEqual(await readdir(uploads), ['.incoming']);
    assert.deepEqual(await readdir(join(uploads, '.incoming')), []);
  });

  await t.test('zapisuje obrazy i film naraz, zachowuje ich kolejność i edytuje je niezależnie', async () => {
    const created = await request('POST', '', media({
      nazwa: 'Obrazy i film', aktywny: false,
    }, imagePart, secondImage, videoPart));
    assert.equal(created.status, 201);
    const { id, pliki } = created.data;
    const path = `/${id}`;
    assert.equal(created.data.kawalek, null);
    assert.equal(created.data.aktywny, false);
    assert.deepEqual(pliki.obrazy.map((image) => image.nazwa), ['żółć.png', 'drugi.png']);
    const [first, second] = pliki.obrazy;
    assert.equal(first.mime_type, 'image/png');
    assert.equal(pliki.film.mime_type, 'video/mp4');
    assert.deepEqual((await request('GET', path)).data.pliki, pliki);
    const list = await request('GET', '?aktywny=false');
    assert.equal(list.status, 200);
    assert.deepEqual(list.data.data.filter((piece) => piece.id === id).map((piece) => piece.pliki), [pliki]);
    assert.equal((await request('GET', `${path}/file/${second.id}`, undefined, {})).status, 401);
    const image = await request('GET', `${path}/file/${first.id}`);
    assert.equal(image.mime, 'image/png');
    assert.deepEqual(image.data, png);
    assert.deepEqual((await request('GET', `${path}/file/${second.id}`)).data, otherPng);
    assert.deepEqual((await request('GET', `${path}/file/obraz`)).data, png);
    assert.equal((await request('GET', `/99999/file/${second.id}`)).status, 404);
    const video = await request('GET', `${path}/file/film`);
    assert.equal(video.mime, 'video/mp4');
    assert.deepEqual(video.data, mp4Header);

    const edited = await request('PATCH', path, { kawalek: 'Nowy opis' });
    assert.equal(edited.status, 200);
    assert.equal(edited.data.kawalek, 'Nowy opis');
    assert.deepEqual(edited.data.pliki, pliki);
    const added = await request('PATCH', path, media({}, ['obraz', png, 'image/png', 'nowy.png']));
    assert.equal(added.status, 200);
    const addedImages = added.data.pliki.obrazy;
    assert.deepEqual(addedImages.slice(0, 2), pliki.obrazy);
    assert.equal(addedImages[2].nazwa, 'nowy.png');
    assert.deepEqual(added.data.pliki.film, pliki.film);
    const history = await request('GET', `${path}/history`);
    assert.deepEqual(history.data[0].previous_value.pliki, pliki);

    assert.equal((await request('PATCH', path, { usun_obrazy: [pliki.film.id] })).status, 400);
    assert.equal((await request('PATCH', path, media({ usun_film: true }, videoPart))).status, 400);
    const kept = await request('PATCH', path, media({
      usun_obrazy: [first.id, addedImages[2].id], kawalek: '',
    }, ['film', mp4Header, 'video/mp4', 'nowy.mp4']));
    assert.equal(kept.status, 200);
    assert.deepEqual(kept.data.pliki.obrazy, [second]);
    assert.equal(kept.data.pliki.film.nazwa, 'nowy.mp4');
    assert.equal(kept.data.kawalek, null);
    await assert.rejects(readFile(join(uploads, first.path)), { code: 'ENOENT' });
    await assert.rejects(readFile(join(uploads, pliki.film.path)), { code: 'ENOENT' });
    assert.equal((await request('GET', `${path}/file/${first.id}`)).status, 404);
    assert.deepEqual((await request('GET', `${path}/file/${second.id}`)).data, otherPng);

    const imageOnly = await request('PATCH', path, { usun_film: true });
    assert.deepEqual(imageOnly.data.pliki, { obrazy: [second], film: null });
    assert.equal((await request('PATCH', path, { usun_obrazy: [second.id] })).status, 400);

    const text = await request('PATCH', path, { usun_obrazy: [second.id], kawalek: 'Treść zamiast plików' });
    assert.equal(text.status, 200);
    assert.deepEqual(text.data.pliki, { obrazy: [], film: null });
    assert.equal(text.data.kawalek, 'Treść zamiast plików');
    assert.equal((await request('GET', `${path}/file/film`)).status, 404);
    assert.deepEqual(await readdir(uploads), ['.incoming']);
    assert.deepEqual(await readdir(join(uploads, '.incoming')), []);
  });

  await t.test('pozwala zapisać dziesięć obrazów z filmem i pilnuje limitu po edycji', async () => {
    const batch = Array.from({ length: 10 }, (_, i) => ['obraz', png, 'image/png', `${i + 1}.png`]);
    const fields = { nazwa: 'Limit galerii', aktywny: true, kawalek: 'Opis' };
    assert.equal((await request('POST', '', media(fields, ...batch, secondImage))).status, 400);
    const created = await request('POST', '', media(fields, ...batch, videoPart));
    assert.equal(created.status, 201);
    const { obrazy, film } = created.data.pliki;
    assert.deepEqual(obrazy.map(({ nazwa }) => nazwa), batch.map((part) => part[3]));
    assert.equal(film.mime_type, 'video/mp4');
    const path = `/${created.data.id}`;
    assert.equal((await request('PATCH', path, media({}, secondImage))).status, 400);
    assert.deepEqual((await request('GET', path)).data.pliki, created.data.pliki);
    const updated = await request('PATCH', path, media({ usun_obrazy: obrazy[0].id }, secondImage));
    assert.equal(updated.status, 200);
    assert.deepEqual(updated.data.pliki.obrazy.slice(0, 9), obrazy.slice(1));
    assert.equal(updated.data.pliki.obrazy[9].nazwa, 'drugi.png');
    assert.deepEqual(updated.data.pliki.film, film);
    const replaced = await request('PATCH', path, media({
      nazwa: fields.nazwa, category_id: category.id, aktywny: true, kawalek: 'Opis',
      usun_obrazy: updated.data.pliki.obrazy.map(({ id }) => id), usun_film: true, tag_ids: '[]',
    }, imagePart));
    assert.equal(replaced.status, 200);
    assert.equal(replaced.data.pliki.obrazy.length, 1);
    assert.equal(replaced.data.pliki.film, null);
  });

  await t.test('administrator trwale usuwa kawałek, jego historię i pliki, a użytkownik może tylko dezaktywować', async () => {
    const { rows: [member] } = await query(
      'INSERT INTO users(username,email,password_hash) VALUES($1,$2,$3) RETURNING id,role',
      ['member', 'member@example.test', 'unused'],
    );
    const memberAuth = { Authorization: `Bearer ${accessToken(member)}` };
    const created = await request('POST', '', media({ nazwa: 'Do usunięcia' }, imagePart, secondImage, videoPart));
    const kept = await request('POST', '', media({ nazwa: 'Pozostaje w bazie' }, imagePart));
    assert.equal(created.status, 201);
    assert.equal(kept.status, 201);
    const { id, pliki } = created.data;
    const path = `/${id}`;
    const permanentPath = `${path}/permanent`;
    assert.equal((await request('PATCH', path, { kawalek: 'Zmieniony opis' })).status, 200);
    assert.equal((await request('GET', `${path}/history`)).data.length, 1);

    assert.equal((await request('DELETE', permanentPath, undefined, {})).status, 401);
    assert.equal((await request('DELETE', permanentPath, undefined, memberAuth)).status, 403);
    assert.equal((await request('DELETE', `/${id}e0/permanent`)).status, 400);
    const deactivated = await request('DELETE', path, undefined, memberAuth);
    assert.equal(deactivated.status, 200);
    assert.equal(deactivated.data.aktywny, false);
    assert.deepEqual((await request('GET', path)).data.pliki, pliki);
    assert.deepEqual((await request('GET', `${path}/file/film`)).data, mp4Header);

    const deleted = await request('DELETE', permanentPath);
    assert.equal(deleted.status, 204);
    assert.equal(deleted.data.length, 0);
    assert.equal((await request('GET', path)).status, 404);
    assert.equal((await request('DELETE', permanentPath)).status, 404);
    assert.equal((await query('SELECT 1 FROM files WHERE piece_id=$1', [id])).rowCount, 0);
    assert.equal((await query('SELECT 1 FROM piece_history WHERE piece_id=$1', [id])).rowCount, 0);
    for (const file of [...pliki.obrazy, pliki.film]) {
      await assert.rejects(readFile(join(uploads, file.path)), { code: 'ENOENT' });
    }
    assert.deepEqual((await request('GET', `/${kept.data.id}/file/obraz`)).data, png);
  });

  await t.test('zgłasza błąd czyszczenia dysku po usunięciu rekordu i sprząta pozostałe pliki', async () => {
    const created = await request('POST', '', media({ nazwa: 'Próba sprzątania' }, imagePart, videoPart));
    assert.equal(created.status, 201);
    const { id, pliki } = created.data;
    const imagePath = join(uploads, pliki.obrazy[0].path);
    await unlink(imagePath);
    await mkdir(imagePath);

    const deleted = await request('DELETE', `/${id}/permanent`);
    assert.equal(deleted.status, 500);
    assert.equal(deleted.data.code, 'PIECE_FILE_CLEANUP_FAILED');
    assert.equal((await request('GET', `/${id}`)).status, 404);
    await assert.rejects(readFile(join(uploads, pliki.film.path)), { code: 'ENOENT' });
  });

  await t.test('filtruje kawałki po kategorii, fragmencie nazwy i statusie przed paginacją', async () => {
    const otherCategoryId = '9007199254740993';
    await query('INSERT INTO categories(id,nazwa) VALUES($1,$2)', [otherCategoryId, 'Druga testowa']);
    const { rows } = await query(`
      INSERT INTO pieces(nazwa,kawalek,category_id,aktywny,uzytkownik_modyfikujacy) VALUES
        ('A: ŻÓŁĆ 50%_', 'Opis', $1, true, $3),
        ('B: żółć 50%_', 'Opis', $1, true, $3),
        ('C: ŻÓŁĆ 50%_', 'Opis', $1, false, $3),
        ('D: ŻÓŁĆ 50%_', 'Opis', $2, true, $3),
        ('E: ŻÓŁĆ 50X', 'Opis', $1, true, $3)
      RETURNING id
    `, [category.id, otherCategoryId, user.id]);
    const [first, second, inactive, other] = rows.map(({ id }) => id);

    async function list(params) {
      const { status, data } = await request('GET', `?${new URLSearchParams(params)}`);
      assert.equal(status, 200, JSON.stringify(data));
      return { ids: data.data.map(({ id }) => id), total: data.total, page: data.page };
    }

    assert.deepEqual(await list({ category_id: otherCategoryId, nazwa: '  ' }), { ids: [other], total: 1, page: 1 });
    assert.deepEqual(await list({ nazwa: ' żółć 50%_ ' }), { ids: [other, inactive, second, first], total: 4, page: 1 });

    const filters = { category_id: category.id, nazwa: 'żółć 50%_', aktywny: 'true', limit: '1' };
    assert.deepEqual(await list(filters), { ids: [second], total: 2, page: 1 });
    assert.deepEqual(await list({ ...filters, page: '2' }), { ids: [first], total: 2, page: 2 });
  });

  await t.test('odrzuca nieprawidłowe filtry kategorii i nazwy', async () => {
    for (const path of [
      '?category_id=9223372036854775808',
      `?category_id=${category.id}&category_id=${category.id}`,
      '?nazwa=abc&nazwa=def',
      '?nazwa=%00',
    ]) {
      const response = await request('GET', path);
      assert.equal(response.status, 400, path);
      assert.equal(typeof response.data.error, 'string');
    }
  });

  await t.test('zarządza tagami i zapisuje wiele tagów kawałka także z załącznikami', async () => {
    const { rows: [member] } = await query(
      'INSERT INTO users(username,email,password_hash) VALUES($1,$2,$3) RETURNING id,role',
      ['tag-member', 'tag-member@example.test', 'unused'],
    );
    const memberAuth = { Authorization: `Bearer ${accessToken(member)}` };
    assert.equal((await tagRequest('GET', '', undefined, {})).status, 401);
    assert.equal((await tagRequest('GET', '', undefined, memberAuth)).status, 200);
    assert.equal((await tagRequest('POST', '', { nazwa: 'Brak uprawnień' }, memberAuth)).status, 403);
    assert.equal((await tagRequest('POST', '', { nazwa: '   ' })).status, 400);
    const first = await tagRequest('POST', '', { nazwa: ' SQL ' });
    const second = await tagRequest('POST', '', { nazwa: 'Pilne' });
    assert.equal(first.status, 201);
    assert.equal(first.data.nazwa, 'SQL');
    assert.equal(second.status, 201);
    assert.equal((await tagRequest('POST', '', { nazwa: 'SQL' })).status, 409);
    assert.equal((await tagRequest('PATCH', `/${second.data.id}`, { nazwa: 'Ważne' }, memberAuth)).status, 403);
    assert.equal((await tagRequest('PATCH', `/${second.data.id}`, { nazwa: 'Ważne' })).data.nazwa, 'Ważne');
    assert.equal((await tagRequest('DELETE', `/${first.data.id}`, undefined, memberAuth)).status, 403);

    const ids = [first.data.id, second.data.id];
    const expected = [{ id: first.data.id, nazwa: 'SQL' }, { id: second.data.id, nazwa: 'Ważne' }];
    const created = await request('POST', '', { nazwa: 'Próba tagów', kawalek: 'Treść', tag_ids: ids });
    assert.equal(created.status, 201);
    assert.deepEqual(created.data.tagi, expected);
    const path = `/${created.data.id}`;
    assert.deepEqual((await request('GET', path)).data.tagi, expected);
    assert.deepEqual((await request('GET', '?nazwa=Próba%20tagów')).data.data[0].tagi, expected);
    assert.equal((await tagRequest('DELETE', `/${first.data.id}`)).status, 409);
    assert.equal((await request('PATCH', path, { tag_ids: [first.data.id, first.data.id] })).status, 400);
    assert.equal((await request('PATCH', path, { nazwa: 'Nie zapisuj', tag_ids: ['99999999'] })).status, 400);
    assert.equal((await request('GET', path)).data.nazwa, 'Próba tagów');
    assert.deepEqual((await request('GET', path)).data.tagi, expected);

    const unchanged = await request('PATCH', path, { kawalek: 'Inna treść' });
    assert.deepEqual(unchanged.data.tagi, expected);
    const updated = await request('PATCH', path, media({ tag_ids: JSON.stringify([second.data.id]) }, imagePart));
    assert.equal(updated.status, 200);
    assert.deepEqual(updated.data.tagi, [expected[1]]);
    assert.deepEqual((await request('GET', `${path}/history`)).data[0].previous_value.tagi, expected);
    assert.equal((await request('PATCH', path, media({ tag_ids: 'nie-json' }, secondImage))).status, 400);
    const cleared = await request('PATCH', path, media({ tag_ids: '[]' }, secondImage));
    assert.equal(cleared.status, 200);
    assert.deepEqual(cleared.data.tagi, []);
    assert.equal((await tagRequest('DELETE', `/${first.data.id}`)).status, 204);
    assert.equal((await tagRequest('DELETE', `/${second.data.id}`)).status, 204);
    assert.equal((await request('DELETE', `${path}/permanent`)).status, 204);
  });

  await t.test('filtruje według wszystkich wybranych tagów przed paginacją', async () => {
    const first = (await tagRequest('POST', '', { nazwa: 'Test filtrowania A' })).data;
    const second = (await tagRequest('POST', '', { nazwa: 'Test filtrowania B' })).data;
    const make = async (nazwa, tag_ids, aktywny = true) => {
      const response = await request('POST', '', { nazwa, kawalek: 'Treść', tag_ids, aktywny });
      assert.equal(response.status, 201);
      return response.data.id;
    };
    const firstOnly = await make('Tag test tylko A', [first.id]);
    const both = await make('Tag test oba', [first.id, second.id]);
    const inactive = await make('Tag test nieaktywny', [first.id, second.id], false);
    const filters = new URLSearchParams({ tag_ids: `${first.id},${second.id}`, category_id: category.id, nazwa: 'Tag test', aktywny: 'true', limit: '1' });
    const list = await request('GET', `?${filters}`);
    assert.equal(list.status, 200);
    assert.equal(list.data.total, 1);
    assert.deepEqual(list.data.data.map(({ id }) => id), [both]);
    const tagOnly = await request('GET', `?tag_ids=${first.id},${second.id}`);
    assert.equal(tagOnly.data.total, 2);
    assert.deepEqual(tagOnly.data.data.map(({ id }) => id), [inactive, both]);
    const all = await request('GET', `?tag_ids=${first.id}&nazwa=Tag%20test&limit=2`);
    assert.equal(all.data.total, 3);
    assert.deepEqual(all.data.data.map(({ id }) => id), [inactive, both]);
    assert.deepEqual((await request('GET', `?tag_ids=${first.id}&nazwa=Tag%20test&limit=2&page=2`)).data.data.map(({ id }) => id), [firstOnly]);
    for (const invalid of ['', '0', `${first.id},${first.id}`, `${first.id},`, '9223372036854775808', `${first.id}&tag_ids=${second.id}`]) {
      assert.equal((await request('GET', `?tag_ids=${invalid}`)).status, 400, invalid);
    }
    await query(script);
    assert.equal((await request('GET', `/${both}`)).data.tagi.length, 2);
    for (const id of [firstOnly, both, inactive]) assert.equal((await request('DELETE', `/${id}/permanent`)).status, 204);
    assert.equal((await tagRequest('DELETE', `/${first.id}`)).status, 204);
    assert.equal((await tagRequest('DELETE', `/${second.id}`)).status, 204);
  });
});
