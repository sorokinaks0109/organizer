// Распознавание речи. Телефон присылает запись (16 кГц, 16 бит, моно), функция возвращает текст.
//  • ?engine=groq — Whisper в Groq (бесплатно, вся запись целиком, до 3 минут);
//  • иначе — Yandex SpeechKit, короткий кусок до 30 секунд.
import { handle, json, requireUser, HttpError } from '../_shared/common.ts';

const MAX_BYTES = 1024 * 1024; // ограничение SpeechKit для короткого аудио
const GROQ_MAX = 8 * 1024 * 1024; // 3 минуты записи ≈ 5,8 МБ

/** WAV-заголовок к «сырому» звуку: Whisper принимает файл, а не поток. */
function wav(pcm: Uint8Array, rate: number): Uint8Array {
  const out = new Uint8Array(44 + pcm.length), v = new DataView(out.buffer);
  const str = (o: number, t: string) => { for (let i = 0; i < t.length; i++) out[o + i] = t.charCodeAt(i); };
  str(0, 'RIFF'); v.setUint32(4, 36 + pcm.length, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  return out;
}

// Whisper на тишине и шуме иногда «досочиняет» фразы из субтитров — их выбрасываем.
const JUNK = /(продолжение следует|субтитр|редактор субтитров|корректор|спасибо за просмотр|подписывайтесь|ставьте лайк|dimatorzok|amara\.org)[^.!?]*[.!?…]*/gi;
function cleanWhisper(segments: { text: string; no_speech_prob?: number; avg_logprob?: number }[]): string {
  return segments
    .filter((x) => !((x.no_speech_prob ?? 0) > 0.6 && (x.avg_logprob ?? 0) < -0.5))
    .map((x) => x.text.replace(JUNK, ' '))
    .join(' ').replace(/\s+/g, ' ').trim();
}

async function groq(audio: Uint8Array, rate: number): Promise<string> {
  const key = Deno.env.get('GROQ_API_KEY');
  if (!key) throw new HttpError(500, 'Не задан GROQ_API_KEY');
  const form = new FormData();
  form.append('file', new Blob([wav(audio, rate).buffer as ArrayBuffer], { type: 'audio/wav' }), 'voice.wav');
  form.append('model', Deno.env.get('GROQ_STT_MODEL') || 'whisper-large-v3');
  form.append('language', 'ru');
  form.append('temperature', '0');
  form.append('response_format', 'verbose_json');
  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(502, `Groq: ${String(data?.error?.message || res.status).replace(/gsk_[A-Za-z0-9]+/g, 'gsk_…').slice(0, 200)}`);
  return Array.isArray(data?.segments) ? cleanWhisper(data.segments) : String(data?.text || '').trim();
}

Deno.serve(handle(async (req) => {
  await requireUser(req);
  const url0 = new URL(req.url);
  if (url0.searchParams.get('engine') === 'groq') {
    const audio = new Uint8Array(await req.arrayBuffer());
    if (!audio.length) return json({ text: '' });
    if (audio.length > GROQ_MAX) throw new HttpError(413, 'Слишком длинная запись');
    return json({ text: await groq(audio, url0.searchParams.get('rate') === '8000' ? 8000 : 16000), engine: 'groq' });
  }
  const key = Deno.env.get('YANDEX_API_KEY'), folder = Deno.env.get('YANDEX_FOLDER_ID');
  if (!key || !folder) throw new HttpError(500, 'Не заданы YANDEX_API_KEY и YANDEX_FOLDER_ID');
  const audio = new Uint8Array(await req.arrayBuffer());
  if (!audio.length) return json({ text: '' });
  if (audio.length > MAX_BYTES) throw new HttpError(413, 'Слишком длинный кусок записи');
  const url = new URL(req.url);
  const rate = url.searchParams.get('rate') === '8000' ? '8000' : '16000';
  const p = new URLSearchParams({ topic: 'general', lang: 'ru-RU', format: 'lpcm', sampleRateHertz: rate, folderId: folder, profanityFilter: 'false' });
  const res = await fetch(`https://stt.api.cloud.yandex.net/speech/v1/stt:recognize?${p}`, {
    method: 'POST', headers: { Authorization: `Api-Key ${key}` }, body: audio,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = String(data?.error_message || data?.message || res.status);
    if (res.status === 401 || res.status === 403 || /permission|scope/i.test(msg)) {
      throw new HttpError(403, 'SpeechKit не разрешён для ключа: добавь сервисному аккаунту роль ai.speechkit-stt.user и область yc.ai.speechkitStt.execute у API-ключа');
    }
    throw new HttpError(502, `SpeechKit: ${msg}`);
  }
  return json({ text: String(data?.result || '').trim() });
}));
