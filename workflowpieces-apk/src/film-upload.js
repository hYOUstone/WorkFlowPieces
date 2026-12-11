const filmSizeLimit = 100 * 1024 * 1024;

export async function prepareFilmUpload(file) {
  if (file.size >= filmSizeLimit) {
    throw new Error('Film musi mieć mniej niż 100 MiB.');
  }
  let bytes;
  try {
    bytes = await file.arrayBuffer();
  } catch (error) {
    if (error?.name !== 'NotReadableError' && error?.name !== 'NotFoundError') throw error;
    throw new Error(
      'Nie można odczytać filmu. Jeśli plik jest jeszcze zapisywany, poczekaj na zakończenie zapisu i wybierz go ponownie.',
      { cause: error }
    );
  }
  return new File([bytes], file.name, { type: file.type, lastModified: file.lastModified });
}
