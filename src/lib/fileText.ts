// Текст из файла: PDF читаем прямо в телефоне, из архива (в том числе с паролем) достаём PDF или картинку.
// Библиотеки тяжёлые, поэтому грузятся только когда понадобились.

/** Текст PDF построчно: кусочки с одной высоты склеиваются в строку. */
export async function pdfText(data: ArrayBuffer): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data) }).promise;
  const lines: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const { items } = await page.getTextContent();
    const rows = new Map<number, { x: number; s: string }[]>();
    for (const it of items) {
      if (!('str' in it) || !it.str.trim()) continue;
      const y = Math.round(it.transform[5] / 3) * 3, x = it.transform[4];
      rows.set(y, [...(rows.get(y) || []), { x, s: it.str }]);
    }
    for (const y of [...rows.keys()].sort((a, b) => b - a)) lines.push(rows.get(y)!.sort((a, b) => a.x - b.x).map((r) => r.s).join(' '));
  }
  return lines.join('\n');
}

export class NeedPassword extends Error {}

/** Первый PDF или картинка из zip-архива. Без пароля или с неверным — NeedPassword. */
export async function fileFromZip(file: File, password?: string): Promise<File> {
  const { ZipReader, BlobReader, BlobWriter } = await import('@zip.js/zip.js');
  const reader = new ZipReader(new BlobReader(file), password ? { password } : {});
  try {
    const entries = await reader.getEntries();
    const e = entries.find((x) => !x.directory && /\.pdf$/i.test(x.filename)) || entries.find((x) => !x.directory && /\.(jpe?g|png)$/i.test(x.filename));
    if (!e || e.directory || !e.getData) throw new Error('В архиве нет PDF или картинки');
    if (e.encrypted && !password) throw new NeedPassword('Архив под паролем');
    try {
      const blob = await e.getData(new BlobWriter());
      const pdf = /\.pdf$/i.test(e.filename);
      return new File([blob], pdf ? 'file.pdf' : 'file.jpg', { type: pdf ? 'application/pdf' : 'image/jpeg' });
    } catch (err) {
      if (/password/i.test((err as Error).message)) throw new NeedPassword('Пароль не подошёл');
      throw err;
    }
  } finally { await reader.close(); }
}
