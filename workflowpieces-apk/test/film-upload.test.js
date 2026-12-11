import assert from 'node:assert/strict';
import { openAsBlob } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { prepareFilmUpload } from '../src/film-upload.js';

test('kopiuje wybrany film do formularza niezależnie od późniejszych zmian na dysku', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'workflowpieces-film-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'film.mp4');
  await writeFile(path, 'pierwotne dane');
  const film = new File([await openAsBlob(path)], 'film.mp4', { type: 'video/mp4' });
  const upload = await prepareFilmUpload(film);
  await writeFile(path, 'nowa zawartość filmu');

  const body = new FormData();
  body.set('film', upload);
  const request = new Request('http://localhost/api/pieces', { method: 'POST', body });
  const part = (await request.formData()).get('film');
  assert.equal(part.name, 'film.mp4');
  assert.equal(part.type, 'video/mp4');
  assert.equal(await part.text(), 'pierwotne dane');
  await assert.rejects(prepareFilmUpload(film), /wybierz go ponownie/);

  const reselected = new File([await openAsBlob(path)], film.name, { type: film.type });
  assert.equal(await (await prepareFilmUpload(reselected)).text(), 'nowa zawartość filmu');
});

test('odrzuca film na limicie API przed odczytaniem go do pamięci', async () => {
  const film = {
    size: 100 * 1024 * 1024,
    arrayBuffer: () => assert.fail('Film na limicie nie powinien być odczytany.')
  };
  await assert.rejects(prepareFilmUpload(film), /Film musi mieć mniej niż 100 MiB/);
});
