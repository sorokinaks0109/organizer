// Проверка накладок: что уже стоит в это время (или в этот день), когда записываешь новое событие или дело со временем.
import { isCancelled, type CalEvent } from './gcal';
import { addDays, iso, parseIso } from './dates';
import type { Item } from './types';

export type Slot = { date: string; start?: string | null; end?: string | null; end_date?: string | null; skipId?: string };
export type Clash = { title: string; when: string; exact: boolean };

const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const HOUR = 60;

/** Со временем — то, что пересекается по времени (без конца считаем час), плюс события «на весь день» (поездки).
 *  Без времени — всё, что стоит в эти дни. */
export function findClashes(s: Slot, events: CalEvent[], tasks: Item[]): Clash[] {
  const out: Clash[] = [];
  const seen = new Set<string>();
  const add = (key: string, c: Clash) => { if (!seen.has(key)) { seen.add(key); out.push(c); } };
  const days: string[] = [s.date];
  if (!s.start && s.end_date) for (let d = addDays(parseIso(s.date), 1), i = 0; iso(d) <= s.end_date && i < 14; d = addDays(d, 1), i++) days.push(iso(d));
  const a = s.start ? min(s.start) : 0;
  let b = s.start ? (s.end ? min(s.end) : a + HOUR) : 24 * 60;
  if (b <= a) b = 24 * 60; // кончается после полуночи
  for (const e of events) {
    if (!days.includes(e.day) || isCancelled(e.title) || e.id === s.skipId) continue;
    const key = 'e' + e.id + e.day;
    if (e.allDay || !e.time) { add(key, { title: e.title, when: days.length > 1 ? `${fmt(e.day)}, весь день` : 'весь день', exact: false }); continue; }
    const ea = min(e.time); let eb = e.endTime ? min(e.endTime) : ea + HOUR; if (eb <= ea) eb = 24 * 60;
    if (!s.start || (ea < b && a < eb)) add(key, { title: e.title, when: (days.length > 1 ? fmt(e.day) + ', ' : '') + e.time + (e.endTime ? '–' + e.endTime : ''), exact: !!s.start });
  }
  for (const t of tasks) {
    if (t.kind !== 'task' || t.done || !t.due_date || !days.includes(t.due_date) || !t.due_time || t.id === s.skipId) continue;
    const ta = min(t.due_time);
    if (!s.start || (ta >= a && ta < b) || (a >= ta && a < ta + 30)) add('t' + t.id, { title: t.title, when: (days.length > 1 ? fmt(t.due_date) + ', ' : '') + t.due_time.slice(0, 5), exact: !!s.start });
  }
  return out.sort((x, y) => Number(y.exact) - Number(x.exact) || x.when.localeCompare(y.when));
}

const fmt = (d: string) => `${Number(d.slice(8, 10))}.${d.slice(5, 7)}`;
