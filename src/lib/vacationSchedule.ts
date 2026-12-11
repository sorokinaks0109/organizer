// График отпусков (PDF, фото или текст) → периоды отпуска на год и как от них меняются выплаты.
import { addDays, iso, parseIso } from './dates';
import { avansForecast, vacationPayments, zpForecast, type Payroll, type Vacation, type VacationPay } from './payroll';

const pad = (n: number) => String(n).padStart(2, '0');
const fullYear = (y?: string) => (!y ? 0 : y.length === 2 ? 2000 + Number(y) : Number(y));
const valid = (s: string) => { const d = parseIso(s); return !Number.isNaN(d.getTime()) && iso(d) === s; };

/** Год графика: «На год 2027» или отдельно стоящий год (не часть даты вида 10.12.2026). */
export function scheduleYear(text: string, today: string): number {
  const m = text.match(/на\s+год[\s\S]{0,80}?(?<![\d.])(20\d\d)(?![\d.])/i);
  if (m) return Number(m[1]);
  const years = [...text.matchAll(/(?<![\d.])(20\d\d)(?![\d.])/g)].map((x) => Number(x[1]));
  if (years.length) return Math.max(...years);
  // Графики составляют в конце года на следующий.
  const y = Number(today.slice(0, 4));
  return Number(today.slice(5, 7)) >= 10 ? y + 1 : y;
}

/** Периоды «24.02 - 26.02» (можно с годом). Даты без года — из шапки графика; «28.12 - 10.01» переходит через год. */
export function parseVacationSchedule(text: string, today: string): { year: number; vacations: Vacation[] } {
  const year = scheduleYear(text, today);
  const t = text.replace(/[ОоOo](?=\d)|(?<=\d)[ОоOo]/g, '0'); // OCR путает 0 и О
  const re = /(?<![\d.])(\d{1,2})[.,/](\d{1,2})(?:[.,/](\d{2}|\d{4}))?\s*(?:[-–—]|по|до)\s*(\d{1,2})[.,/](\d{1,2})(?:[.,/](\d{2}|\d{4}))?(?![\d])/gi;
  const out: Vacation[] = [];
  for (const m of t.matchAll(re)) {
    const y1 = fullYear(m[3]) || year;
    let y2 = fullYear(m[6]) || y1;
    const start = `${y1}-${pad(+m[2])}-${pad(+m[1])}`; let end = `${y2}-${pad(+m[5])}-${pad(+m[4])}`;
    if (!m[6] && end < start) { y2 = y1 + 1; end = `${y2}-${pad(+m[5])}-${pad(+m[4])}`; }
    if (!valid(start) || !valid(end) || end < start) continue;
    if ((parseIso(end).getTime() - parseIso(start).getTime()) / 864e5 > 60) continue;
    if (!out.some((v) => v.start === start && v.end === end)) out.push({ start, end });
  }
  out.sort((a, b) => a.start.localeCompare(b.start));
  return { year, vacations: out };
}

/** Новые отпуска года заменяют старые этого года; отпуска других лет остаются. */
export function mergeVacations(old: Vacation[], year: number, fresh: Vacation[]): Vacation[] {
  const y = String(year);
  const keep = old.filter((v) => v.start.slice(0, 4) !== y && v.end.slice(0, 4) !== y);
  return [...keep, ...fresh].sort((a, b) => a.start.localeCompare(b.start));
}

export const calendarDays = (v: Vacation) => Math.round((parseIso(v.end).getTime() - parseIso(v.start).getTime()) / 864e5) + 1;

/** Какие выплаты изменятся: аванс и расчёт за месяцы, которые задевает старый или новый отпуск. */
export type PayChange = { ym: string; avans: [number, number]; zp: [number, number] };
export function payrollChanges(p: Payroll, before: Vacation[], after: Vacation[]): PayChange[] {
  const months = new Set<string>();
  for (const v of [...before, ...after]) for (let d = parseIso(v.start); iso(d) <= v.end; d = addDays(d, 1)) months.add(iso(d).slice(0, 7));
  const calc = (vac: Vacation[], ym: string) => {
    const q = { ...p, vacations: vac };
    const a = Math.round(avansForecast(ym, q).amount);
    return [a, Math.round(zpForecast(ym, q, a).amount)] as const;
  };
  return [...months].sort().map((ym) => {
    const [a0, z0] = calc(before, ym), [a1, z1] = calc(after, ym);
    return { ym, avans: [a0, a1] as [number, number], zp: [z0, z1] as [number, number] };
  }).filter((c) => c.avans[0] !== c.avans[1] || c.zp[0] !== c.zp[1]);
}

export const vacationPaysFor = (p: Payroll, vacations: Vacation[]): VacationPay[] => vacationPayments({ ...p, vacations });
