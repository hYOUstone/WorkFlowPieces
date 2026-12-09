import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import express from 'express';

const databaseUrl = process.env.TEST_DATABASE_URL;

test('nazwa kawałka jest walidowana, zapisywana i zachowywana w historii', {
  skip: !databaseUrl && 'Ustaw TEST_DATABASE_URL, aby uruchomić test z PostgreSQL.',
}, async (t) => {
  const schema = `pieces_test_${randomBytes(8).toString('hex')}`;
  const url = new URL(databaseUrl);
  url.searchParams.set('options', `-csearch_path=${schema}`);
  process.env.DATABASE_URL = url.href;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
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
  await query(await readFile(new URL('../sql/schema.sql', import.meta.url), 'utf8'));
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
  const headers = { Authorization: `Bearer ${accessToken(user)}`, 'Content-Type': 'application/json' };
  async function request(method, path, body) {
    const response = await fetch(`${base}${path}`, { method, headers, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  }

  const fields = { kawalek: 'SELECT 1', typ: 'sql', aktywny: false };
  const nazwa = 'N'.repeat(100);
  for (const invalid of [undefined, ' \t ', `${nazwa}N`]) {
    const response = await request('POST', '', { ...fields, nazwa: invalid });
    assert.equal(response.status, 400);
    assert.ok(response.data.error.fieldErrors.nazwa.length);
  }

  const created = await request('POST', '', { ...fields, nazwa: ` ${nazwa} ` });
  assert.equal(created.status, 201);
  assert.equal(created.data.nazwa, nazwa);
  const path = `/${created.data.id}`;

  const invalidEdit = await request('PATCH', path, { nazwa: '   ' });
  assert.equal(invalidEdit.status, 400);
  assert.ok(invalidEdit.data.error.fieldErrors.nazwa.length);

  const renamed = await request('PATCH', path, { nazwa: ' Nowa nazwa ' });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.data.nazwa, 'Nowa nazwa');
  for (const [field, value] of Object.entries(fields)) assert.equal(renamed.data[field], value);

  const edited = await request('PUT', path, { typ: 'postgresql' });
  assert.equal(edited.status, 200);
  const saved = await request('GET', path);
  assert.equal(saved.data.nazwa, 'Nowa nazwa');
  assert.equal(saved.data.typ, 'postgresql');
  const history = await request('GET', `${path}/history`);
  assert.ok(history.data.some((entry) => entry.previous_value.nazwa === nazwa));
});
