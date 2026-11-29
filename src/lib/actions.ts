// Сохранение того, что разобрала нейросеть: дела, события в календарь, заметки, деньги, желания, здоровье.
import { callFn } from './supabase';
import { periodOf } from './money';
import { addIncome, monthOrNew, payRow } from './moneyActions';
import { DEFAULT_HEALTH, DEFAULT_SPEND_CATS, INCOME_SOURCES, PROJECT_STATUS, type Parsed, type ProjectStatus } from './types';
import { addDays, iso, MON_SHORT, parseIso, todayIso, WD_FULL } from './dates';
import type { CalEvent } from './gcal';
import type { useStore } from './store';

type Store = ReturnType<typeof useStore>;
const REMINDS = ['now', '15m', '30m', 'hour', '2h', 'day', '2d', 'week', 'none'];
const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } })();

/** Неоплаченные платежи текущего периода — чтобы «оплатила ТСЖ» отметило нужную строку. */
function openPayments(store: Store) {
  const p = periodOf(todayIso());
  return (monthOrNew(store, p.ym).plan[p.key] || []).filter((r) => !r.paid);
}

/** Дата в виде YYYY-MM-DD из того, что вернула нейросеть: «2027-7-2», «02.07.2027», «02.07» (ближайшая будущая). */
export function normDate(v: unknown, today = todayIso()): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?$/);
  if (!m) return null;
  const mm = m[2].padStart(2, '0'), dd = m[1].padStart(2, '0');
  if (m[3]) return `${m[3]}-${mm}-${dd}`;
  const y = Number(today.slice(0, 4));
  const cand = `${y}-${mm}-${dd}`;
  return cand >= today ? cand : `${y + 1}-${mm}-${dd}`;
}

/** Подпись записи для сообщений: название дела, трата, платёж или пункт здоровья. */
export function parsedLabel(p: Parsed): string {
  return p.type === 'health' ? 'отметка здоровья' : p.type === 'paid' ? p.name : p.type === 'expense' || p.type === 'income' ? p.what
    : p.type === 'event_update' || p.type === 'event_delete' || p.type === 'task_update' || p.type === 'project_update' ? p.was : p.title;
}
const shortDay = (d: string) => { const x = parseIso(d); return `${x.getDate()} ${MON_SHORT[x.getMonth()]}`; };

/** Фото с телефона — уменьшаем до 1600 px по длинной стороне, в JPEG: так быстро уходит и хорошо читается. */
export async function imageForAi(file: File): Promise<{ data: string; mime: string; preview: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('Не удалось открыть картинку')); i.src = url; });
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const preview = c.toDataURL('image/jpeg', 0.85);
    return { data: preview.slice(preview.indexOf(',') + 1), mime: 'image/jpeg', preview };
  } finally { URL.revokeObjectURL(url); }
}

/** Кто разобрал последнюю запись: groq, yandex или claude — показывается мелко под карточками. */
export let lastProvider = '';
/** Почему Groq не ответил (если разбор ушёл запасному Яндексу) — показывается рядом, чтобы не искать в логах. */
export let lastGroqError = '';

export async function parseVoice(text: string, store: Store, preferArea?: string | null, calendar: CalEvent[] = [], image?: { data: string; mime: string } | null): Promise<Parsed[]> {
  const { areas, projects, people, settings } = store;
  const d = new Date();
  const ordered = preferArea ? [...areas].sort((a, b) => (a.id === preferArea ? -1 : b.id === preferArea ? 1 : 0)) : areas;
  const health = settings.health ?? DEFAULT_HEALTH;
  const payments = openPayments(store);
  // Чтобы голосом можно было исправить уже существующее: ближайшие события и открытые дела.
  // Нейросеть платная и считает объём текста, поэтому списки короткие: события на месяц вперёд, не больше 40,
  // и 40 дел — сначала с ближайшим сроком, потом недавние без срока.
  const from = iso(addDays(new Date(), -3)), to = iso(addDays(new Date(), 31));
  const evs = [...new Map(calendar.filter((e) => e.day >= from && e.day <= to).map((e) => [e.id, e])).values()]
    .sort((a, b) => (a.day + a.time).localeCompare(b.day + b.time)).slice(0, 40);
  const open = store.items.filter((t) => t.kind === 'task' && !t.done);
  const openTasks = [...open.filter((t) => t.due_date).sort((a, b) => a.due_date!.localeCompare(b.due_date!)).slice(0, 25), ...open.filter((t) => !t.due_date).slice(-15)];
  // Вместо длинных id (36–50 знаков) — короткие метки «a1», «e3»: нейросеть считает объём текста, а id в нём — большая часть.
  const short = new Map<string, string>(), long = new Map<string, string>();
  const al = (prefix: string, id: string) => { const k = `${prefix}:${id}`; let s = short.get(k); if (!s) { s = prefix + (short.size + 1); short.set(k, s); long.set(s, id); } return s; };
  const res = await callFn<{ items: Parsed[]; raw?: string; provider?: string; groqError?: string }>('assistant', {
    text: preferArea ? `${text}\n\n(Записано внутри сферы «${areas.find((a) => a.id === preferArea)?.name}» — если не сказано иное, клади туда.)` : text,
    today: todayIso(), weekday: WD_FULL[d.getDay()],
    areas: ordered.map((a) => ({ id: al('a', a.id), name: a.name, keywords: (a.keywords || []).slice(0, 8), projects: projects.filter((p) => p.area_id === a.id && !p.done).map((p) => ({ id: al('p', p.id), name: p.name, status: PROJECT_STATUS[p.status ?? 'active'].name })) })),
    people: people.map((p) => ({ id: al('u', p.id), name: p.name })),
    spendCats: settings.spendCats?.length ? settings.spendCats : DEFAULT_SPEND_CATS,
    incomeSources: INCOME_SOURCES,
    health: health.map((h) => ({ id: al('h', h.id), name: h.name, kind: h.kind })),
    payments: payments.map((r) => ({ id: al('r', r.id), name: r.name, sum: r.sum })),
    events: evs.map((e) => ({ id: al('e', e.id), title: e.title, date: e.day, time: e.time })),
    tasks: openTasks.map((t) => ({ id: al('t', t.id), title: t.title, date: t.due_date })),
    image: image ? { data: image.data, mime: image.mime } : null,
  });
  lastProvider = res.provider || ''; lastGroqError = res.groqError || '';
  const ids = new Set(areas.map((a) => a.id)), pids = new Set(projects.map((p) => p.id)), peopleIds = new Set(people.map((p) => p.id));
  const okD = (v: unknown) => normDate(v);
  // Траты и доходы не бывают в будущем: если нейросеть перенесла на них дату события — ставим сегодня.
  const okS = (v: unknown) => (typeof v === 'string' && v in PROJECT_STATUS ? (v as ProjectStatus) : null);
  const pastD = (v: unknown) => { const x = okD(v); return x && x <= todayIso() ? x : null; };
  // Конец многодневного события — не раньше начала; часовой пояс — только настоящий (Europe/Moscow, Asia/Krasnoyarsk…).
  const endD = (from: unknown, v: unknown) => { const a = okD(from), b = okD(v); return a && b && b > a ? b : null; };
  const okTz = (v: unknown) => { if (typeof v !== 'string' || !v.includes('/')) return null; try { new Intl.DateTimeFormat('ru', { timeZone: v }); return v; } catch { return null; } };
  const okT = (v: unknown) => (typeof v === 'string' && /^\d{2}:\d{2}$/.test(v) ? v : null);
  const area = (v: unknown) => (typeof v === 'string' && ids.has(v) ? v : preferArea ?? null);
  // Дела новой записи могут относиться к проекту, который создаётся в этой же фразе: ссылка «new:<название>».
  const newTitles = (res.items as Record<string, unknown>[]).filter((x) => x?.type === 'project' && x.title).map((x) => String(x.title).trim());
  const proj = (v: unknown, np?: unknown) => {
    if (typeof v === 'string' && pids.has(v)) return v;
    const t = typeof np === 'string' ? np.trim().toLowerCase() : '';
    const hit = t && newTitles.find((x) => x.toLowerCase() === t);
    return hit ? `new:${hit}` : null;
  };
  const ppl = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && peopleIds.has(x)) : []);
  const out: Parsed[] = [];
  const un = (v: unknown) => (typeof v === 'string' && long.has(v) ? long.get(v)! : v);
  for (const raw of res.items as Record<string, unknown>[]) {
    if (!raw || typeof raw !== 'object') continue;
    for (const k of ['area_id', 'project_id', 'row_id', 'event_id', 'item_id']) if (k in raw) raw[k] = un(raw[k]);
    if (Array.isArray(raw.people)) raw.people = raw.people.map(un);
    // Нейросеть иногда пишет название в другом поле или придумывает свой тип — приводим к нашему.
    if (!raw.title && (raw.name || raw.text)) raw.title = raw.name || raw.text;
    if (raw.type === 'birthday') { raw.type = 'event'; raw.repeat ??= 'YEARLY'; }
    if (raw.type === 'event' && !raw.date && raw.start && okD(raw.start)) { raw.date = raw.start; raw.start = null; }
    const t = raw.type;
    if ((t === 'task' || t === 'note' || t === 'wish') && !raw.title) continue;
    if (t === 'task') out.push({ type: 'task', title: String(raw.title), area_id: area(raw.area_id), project_id: proj(raw.project_id, raw.new_project), date: okD(raw.date), time: okT(raw.time), calendar: !!raw.calendar, people: ppl(raw.people), remind: REMINDS.includes(raw.remind as string) ? (raw.remind as string) : null });
    else if (t === 'event' && raw.title && okD(raw.date)) out.push({ type: 'event', title: String(raw.title), area_id: area(raw.area_id), project_id: proj(raw.project_id, raw.new_project), date: okD(raw.date)!, end_date: endD(raw.date, raw.end_date), start: okT(raw.start), end: okT(raw.end), tz: okTz(raw.tz), end_tz: okTz(raw.end_tz), repeat: ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(raw.repeat as string) ? (raw.repeat as string) : null, remind: REMINDS.includes(raw.remind as string) ? (raw.remind as string) : null, people: ppl(raw.people) });
    else if (t === 'note') out.push({ type: 'note', title: String(raw.title), area_id: area(raw.area_id), project_id: proj(raw.project_id, raw.new_project) });
    else if (t === 'expense' && Number(raw.amount) > 0) out.push({ type: 'expense', what: String(raw.what || 'Без названия'), amount: Math.round(Number(raw.amount)), category: String(raw.category || 'Прочее'), wb: !!raw.wb, date: pastD(raw.date) });
    else if (t === 'income' && Number(raw.amount) > 0) {
      const source = INCOME_SOURCES.includes(raw.source as string) ? (raw.source as string) : 'Прочее';
      const target = raw.target === 'reserve' || raw.target === 'wish' ? raw.target : source === 'Отпускные' ? 'reserve' : 'live';
      out.push({ type: 'income', what: String(raw.what || 'Доход'), amount: Math.round(Number(raw.amount)), source, date: pastD(raw.date), target, wish_id: null });
    } else if (t === 'wish') out.push({ type: 'wish', title: String(raw.title), area_id: area(raw.area_id), target_sum: Number(raw.target_sum) > 0 ? Math.round(Number(raw.target_sum)) : null });
    else if (t === 'paid') {
      const row = payments.find((r) => r.id === raw.row_id);
      if (row) out.push({ type: 'paid', row_id: row.id, name: row.name, amount: Number(raw.amount) > 0 ? Math.round(Number(raw.amount)) : row.sum });
    } else if (t === 'event_update' || t === 'event_delete') {
      const e = evs.find((x) => x.id === raw.event_id);
      if (!e) continue;
      const was = `${e.title} · ${shortDay(e.day)}${e.time ? ', ' + e.time : ''}`;
      if (t === 'event_delete') out.push({ type: 'event_delete', event_id: e.id, calendarId: e.calendarId, was });
      else {
        const u = { title: raw.title && raw.title !== e.title ? String(raw.title) : null, date: okD(raw.date) !== e.day ? okD(raw.date) : null, start: okT(raw.start) !== e.time ? okT(raw.start) : null, end: okT(raw.end), remind: REMINDS.includes(raw.remind as string) ? (raw.remind as string) : null };
        if (u.title || u.date || u.start || u.end || u.remind) out.push({ type: 'event_update', event_id: e.id, calendarId: e.calendarId, was, ...u });
      }
    } else if (t === 'project' && raw.title) {
      out.push({ type: 'project', title: String(raw.title), area_id: area(raw.area_id), status: okS(raw.status) ?? 'active', note: raw.note ? String(raw.note) : null });
    } else if (t === 'project_update') {
      const pr = projects.find((x) => x.id === raw.project_id);
      const u = { status: okS(raw.status), note: raw.note ? String(raw.note) : null };
      if (pr && (u.status || u.note)) out.push({ type: 'project_update', project_id: pr.id, was: pr.name, ...u });
    } else if (t === 'task_update') {
      const it = openTasks.find((x) => x.id === raw.item_id);
      if (!it) continue;
      const u = { title: raw.title && raw.title !== it.title ? String(raw.title) : null, date: okD(raw.date), time: okT(raw.time), done: raw.done === true ? true : null };
      if (u.title || u.date || u.time || u.done) out.push({ type: 'task_update', item_id: it.id, was: it.title, ...u });
    } else if (t === 'health') {
      const h = health.find((x) => x.id === raw.item_id);
      if (h) out.push({ type: 'health', item_id: h.id, value: Math.max(1, Math.round(Number(raw.value) || 1)) });
    }
  }
  if (!out.length && (res.items.length || res.raw)) {
    // Чтобы было понятно, что пошло не так, показываем начало ответа нейросети.
    throw new Error(`Нейросеть ответила непонятно, ничего не записала. Пришли этот текст в чат: ${(res.raw || JSON.stringify(res.items)).slice(0, 300)}`);
  }
  return out;
}

export async function createCalendarEvent(e: { title: string; date: string; endDate?: string | null; start?: string | null; end?: string | null; tz?: string | null; endTz?: string | null; repeat?: string | null; remind?: string | null; attendees?: string[]; note?: string }) {
  return callFn<{ id: string; link: string; calendarId: string }>('gcal', { action: 'create', event: { ...e, timeZone: TZ } });
}

/** Отметка чек-листа здоровья за день: галочка ставится, счётчик прибавляется. */
export async function markHealth(store: Store, item_id: string, value: number, day = todayIso()) {
  await store.upsert('health_log', { day, item_id, value }, ['day', 'item_id']);
}

/** Сохраняет разобранные записи. Возвращает текст для всплывающего сообщения. */
export async function saveParsed(input: Parsed[], store: Store): Promise<string> {
  let saved = 0; const problems: string[] = []; const done: string[] = [];
  // Сначала новые проекты: дела из той же фразы ссылаются на них как «new:<название>».
  const list = [...input.filter((p) => p.type === 'project'), ...input.filter((p) => p.type !== 'project')];
  const created = new Map<string, { id: string; area_id: string | null }>();
  const link = <T extends { project_id: string | null; area_id: string | null }>(p: T): T => {
    if (!p.project_id?.startsWith('new:')) return p;
    const pr = created.get(p.project_id.slice(4).toLowerCase());
    return { ...p, project_id: pr?.id ?? null, area_id: p.area_id ?? pr?.area_id ?? null };
  };
  const emails = (ids?: string[]) => (ids || []).map((id) => store.people.find((p) => p.id === id)?.email).filter((x): x is string => !!x);
  for (const orig of list) {
    const before = saved;
    const p = orig.type === 'task' || orig.type === 'note' || orig.type === 'event' ? link(orig) : orig;
    try {
      if (p.type === 'task' || p.type === 'note') {
        const row = await store.insert('items', { kind: p.type, title: p.title, area_id: p.area_id, project_id: p.project_id, due_date: p.type === 'task' ? p.date : null, due_time: p.type === 'task' ? p.time : null });
        saved++;
        if (row && p.type === 'task' && p.date && (p.calendar || p.people?.length)) {
          const ev = await createCalendarEvent({ title: p.title, date: p.date, start: p.time, remind: p.remind, attendees: emails(p.people) });
          await store.update('items', { id: row.id }, { gcal_event_id: ev.id });
          await store.upsert('event_links', { event_id: ev.id, area_id: p.area_id, project_id: p.project_id });
        }
      } else if (p.type === 'event') {
        const ev = await createCalendarEvent({ title: p.title, date: p.date, endDate: p.end_date ?? null, start: p.start, end: p.end, tz: p.tz ?? null, endTz: p.end_tz ?? null, repeat: p.repeat, remind: p.remind, attendees: emails(p.people) });
        await store.upsert('event_links', { event_id: ev.id, area_id: p.area_id, project_id: p.project_id });
        saved++;
      } else if (p.type === 'expense') {
        await store.insert('expenses', { what: p.what, amount: p.amount, category: p.category, wb: !!p.wb, spent_on: p.date || todayIso(), kind: 'spend' }); saved++;
      } else if (p.type === 'income') {
        await addIncome(store, { what: p.what, amount: p.amount, source: p.source, got_on: p.date, target: p.target, wish_id: p.wish_id }); saved++;
      } else if (p.type === 'wish') {
        await store.insert('wishes', { title: p.title, area_id: p.area_id, target_sum: p.target_sum }); saved++;
      } else if (p.type === 'paid') {
        const per = periodOf(todayIso());
        const row = (monthOrNew(store, per.ym).plan[per.key] || []).find((r) => r.id === p.row_id);
        if (row && !row.paid) { await payRow(store, per, row, p.amount); saved++; }
      } else if (p.type === 'event_update') {
        await callFn('gcal', { action: 'update', id: p.event_id, calendarId: p.calendarId, timeZone: TZ, changes: { title: p.title, date: p.date, start: p.start, end: p.end, remind: p.remind ?? null } }); saved++;
      } else if (p.type === 'event_delete') {
        await callFn('gcal', { action: 'delete', id: p.event_id, calendarId: p.calendarId });
        await store.remove('event_links', { event_id: p.event_id }); saved++;
      } else if (p.type === 'project') {
        const row = await store.insert('projects', { name: p.title, area_id: p.area_id, status: p.status, done: p.status === 'done', note: p.note, keywords: [], sort: store.projects.length });
        if (row) created.set(p.title.trim().toLowerCase(), { id: row.id, area_id: p.area_id });
        saved++;
      } else if (p.type === 'project_update') {
        await store.update('projects', { id: p.project_id }, { ...(p.status ? { status: p.status, done: p.status === 'done' } : {}), ...(p.note ? { note: p.note } : {}), status_at: new Date().toISOString() }); saved++;
      } else if (p.type === 'task_update') {
        await store.update('items', { id: p.item_id }, {
          ...(p.title ? { title: p.title } : {}), ...(p.date ? { due_date: p.date } : {}), ...(p.time ? { due_time: p.time } : {}),
          ...(p.done ? { done: true, done_at: new Date().toISOString() } : {}),
        }); saved++;
      } else if (p.type === 'health') {
        const h = (store.settings.health ?? DEFAULT_HEALTH).find((x) => x.id === p.item_id);
        const cur = store.health_log.find((x) => x.day === todayIso() && x.item_id === p.item_id)?.value || 0;
        await markHealth(store, p.item_id, h?.kind === 'count' ? cur + p.value : 1); saved++;
      }
      if (saved > before) done.push(p.type === 'expense' ? `трата ${p.amount} ₽` : p.type === 'income' ? `доход ${p.amount} ₽` : p.type === 'event' ? 'событие в календарь' : p.type === 'paid' ? `оплачено: ${p.name}` : p.type === 'health' ? 'отметка здоровья' : p.type === 'note' ? 'заметка' : p.type === 'wish' ? 'желание' : p.type === 'event_update' ? 'событие изменено' : p.type === 'event_delete' ? 'событие удалено' : p.type === 'task_update' ? (p.done ? 'дело сделано' : 'дело изменено') : p.type === 'project' ? `проект «${p.title}»` : p.type === 'project_update' ? `статус «${p.was}»` : 'дело');
    } catch (e) { problems.push(`${parsedLabel(p)}: ${(e as Error).message}`); }
  }
  const ok = done.length ? `Сохранено: ${done.join(', ')}` : 'Ничего не сохранено';
  return problems.length ? `${ok}. Не вышло: ${problems.join('; ')}` : ok;
}
