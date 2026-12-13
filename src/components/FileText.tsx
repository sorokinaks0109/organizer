// Один способ прочитать файл везде: PDF, архив (в том числе с паролем), скрин или фото → текст.
// Используют график банка, график отпусков и «Записать».
import { useState, type ReactNode } from 'react';
import { imageForAi } from '../lib/actions';
import { callFn } from '../lib/supabase';
import { fileFromZip, NeedPassword, pdfText } from '../lib/fileText';

export const FILE_ACCEPT = '.pdf,.zip,application/pdf,application/zip,image/*';
const isZip = (f: File) => /\.zip$/i.test(f.name) || f.type.includes('zip');
const isPdf = (f: File) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf';

/** read(file) — текст попадёт в onText. Картинку можно забрать как есть (onImage) — иначе распознаём текст на ней.
 *  ui — поле пароля архива и сообщения; вставить в окно рядом с кнопкой. */
export function useFileText(onText: (text: string) => void, onImage?: (f: File) => void) {
  const [zip, setZip] = useState<File | null>(null);
  const [pass, setPass] = useState('');
  const [state, setState] = useState('');

  const read = async (f: File, password?: string): Promise<void> => {
    try {
      if (isZip(f)) {
        setState('Открываю архив…');
        let inner: File;
        try { inner = await fileFromZip(f, password); } catch (e) {
          if (e instanceof NeedPassword) { setZip(f); setState(password ? 'Пароль не подошёл — проверь и нажми «Открыть».' : 'Архив под паролем — впиши пароль.'); return; }
          throw e;
        }
        setZip(null); setPass('');
        return read(inner);
      }
      if (isPdf(f)) {
        setState('Читаю PDF…');
        const t = await pdfText(await f.arrayBuffer());
        if (t.trim()) { setState(''); onText(t); return; }
        setState('В PDF нет текста (это скан) — сделай скрин страницы и загрузи картинку.'); return;
      }
      if (onImage) { setState(''); onImage(f); return; }
      setState('Читаю текст с картинки…');
      const img = await imageForAi(f);
      const res = await callFn<{ text: string }>('assistant', { mode: 'ocr', text: '', image: { data: img.data, mime: img.mime } });
      setState(res.text ? '' : 'На картинке не нашлось текста.');
      if (res.text) onText(res.text);
    } catch (e) { setState((e as Error).message); }
  };

  const ui: ReactNode = <>
    {zip && (
      <div className="row">
        <input className="field" type="password" autoComplete="off" placeholder="Пароль архива" value={pass} onChange={(e) => setPass(e.target.value)} />
        <button className="btn" type="button" disabled={!pass} onClick={() => read(zip, pass)}>Открыть</button>
      </div>
    )}
    {state && <span className="msg">{state}</span>}
  </>;
  return { read, ui };
}

/** Кнопка «📎 Файл»: PDF, архив, скрин или фото. */
export function FileButton({ read, label = '📎 Файл: PDF, архив, скрин' }: { read: (f: File) => void; label?: string }) {
  return <label className="btn" style={{ alignSelf: 'flex-start' }}>{label}<input type="file" accept={FILE_ACCEPT} hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); e.target.value = ''; }} /></label>;
}
