// График платежей банка из текста (скрин через распознавание текста или вставленный список):
// «9 560,77 ₽ · 16 декабря», «16 янв 12 552 ₽», «16.02.2027 12226».
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'ма', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const DATE_WORD = /(\d{1,2})\s+(янв|фев|мар|апр|ма[йя]|июн|июл|авг|сен|окт|ноя|дек)[а-яё]*\.?(?:\s+(\d{4}))?/gi;
const DATE_NUM = /\b(\d{1,2})\.(\d{1,2})\.(\d{2,4})\b/g;
const MONEY = /(\d{1,3}(?:[   ]\d{3})+|\d{3,7})(?:[.,](\d{1,2}))?\s*(?:₽|руб\.?|р\.?|p\.?)(?![а-яёa-z])/gi; // распознавание читает «₽» как русскую или латинскую «Р»
const BARE = /(\d{1,3}(?:[   ]\d{3})+|\d{3,7})(?:[.,](\d{1,2}))?/g;

export type BankRow = { ym: string; sum: number };
type Tok = { at: number; kind: 'date'; month: number; year: number | null } | { at: number; kind: 'money'; sum: number } | { at: number; kind: 'year'; year: number };

const toSum = (a: string, b?: string) => Number(a.replace(/[   ]/g, '') + (b ? '.' + b.padEnd(2, '0') : ''));
const monthOf = (w: string) => { const l = w.toLowerCase(); return MONTHS.findIndex((m) => l.startsWith(m)) + 1; };

export function parseBankSchedule(text: string, today: string): BankRow[] {
  const toks: Tok[] = [];
  const taken: [number, number][] = [];
  const free = (a: number, b: number) => !taken.some(([x, y]) => a < y && x < b);
  for (const m of text.matchAll(DATE_NUM)) { const y = Number(m[3]); toks.push({ at: m.index!, kind: 'date', month: Number(m[2]), year: y < 100 ? 2000 + y : y }); taken.push([m.index!, m.index! + m[0].length]); }
  for (const m of text.matchAll(DATE_WORD)) { if (!free(m.index!, m.index! + m[0].length)) continue; toks.push({ at: m.index!, kind: 'date', month: monthOf(m[2]), year: m[3] ? Number(m[3]) : null }); taken.push([m.index!, m.index! + m[0].length]); }
  for (const m of text.matchAll(MONEY)) { if (!free(m.index!, m.index! + m[0].length)) continue; toks.push({ at: m.index!, kind: 'money', sum: toSum(m[1], m[2]) }); taken.push([m.index!, m.index! + m[0].length]); }
  // Вставленный список без «₽»: в строке с датой число после даты — сумма.
  let pos = 0;
  for (const line of text.split('\n')) {
    const lineEnd = pos + line.length;
    const hasDate = toks.some((t) => t.kind === 'date' && t.at >= pos && t.at < lineEnd);
    const hasMoney = toks.some((t) => t.kind === 'money' && t.at >= pos && t.at < lineEnd);
    if (hasDate && !hasMoney) for (const m of line.matchAll(BARE)) { const a = pos + m.index!; if (free(a, a + m[0].length) && toSum(m[1], m[2]) >= 100) { toks.push({ at: a, kind: 'money', sum: toSum(m[1], m[2]) }); taken.push([a, a + m[0].length]); break; } }
    const y = line.trim().match(/^(20\d\d)$/);
    if (y) toks.push({ at: pos, kind: 'year', year: Number(y[1]) });
    pos = lineEnd + 1;
  }
  toks.sort((a, b) => a.at - b.at);
  // Пары «дата + сумма» по очереди: подходит и «сумма — дата», и сетка, которую распознавание читает рядами (даты, потом суммы).
  const pairs: { month: number; year: number | null; hint: number | null; sum: number }[] = [];
  const dates: { month: number; year: number | null; hint: number | null }[] = [], sums: number[] = [];
  let hint: number | null = null;
  for (const t of toks) {
    if (t.kind === 'year') { hint = t.year; continue; }
    if (t.kind === 'date') dates.push({ month: t.month, year: t.year, hint }); else sums.push(t.sum);
    while (dates.length && sums.length) pairs.push({ ...dates.shift()!, sum: sums.shift()! });
  }
  // Год: указан — берём; нет — с текущего месяца вперёд, месяц меньше прошлого — следующий год.
  const [ty, tm] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  let y = ty, prev = 0;
  const out = new Map<string, number>();
  for (const p of pairs) {
    if (p.year) y = p.year;
    else {
      if (!prev && p.month < tm) y = ty + 1;
      else if (prev && p.month < prev) y++;
      if (p.hint && p.hint > y) y = p.hint;
    }
    prev = p.month;
    const ym = `${y}-${String(p.month).padStart(2, '0')}`;
    if (!out.has(ym)) out.set(ym, p.sum);
  }
  return [...out.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([ym, sum]) => ({ ym, sum }));
}

/** Обычный платёж — самая частая сумма графика. */
export function usualPayment(rows: BankRow[]): number {
  const cnt = new Map<number, number>();
  for (const r of rows) cnt.set(r.sum, (cnt.get(r.sum) || 0) + 1);
  return [...cnt.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 0;
}
