// Деньги по выплатам: аванс 28-го и зарплата 13-го делят месяц на два периода.
// План платежей хранится в money_months: строка месяца M содержит аванс 28.M и зарплату 13.(M+1).
import { iso, parseIso, ymShift } from './dates';
import type { Expense, Income, MoneyMonth, PlanRow } from './types';

export type PayKey = 'avans' | 'zp';
export type Period = { ym: string; key: PayKey };
export const PAY: Record<PayKey, { name: string; day: number; shift: number }> = {
  avans: { name: 'Аванс', day: 28, shift: 0 },
  zp: { name: 'Зарплата', day: 13, shift: 1 },
};
/** Категории, которые в итогах идут как накопления, а не как прожитые деньги. */
export const SAVING_CATS = ['Инвестиции', 'Накопления', 'Резерв'];
/** Источник для переводов между текущими деньгами и резервом: в итогах это не доход. */
export const TRANSFER = 'Перевод резерва';

const dayOf = (ym: string, d: number) => `${ym}-${String(d).padStart(2, '0')}`;

/** К какому периоду относится дата. */
export function periodOf(date: string): Period {
  const ym = date.slice(0, 7), d = Number(date.slice(8, 10));
  if (d >= 28) return { ym, key: 'avans' };
  if (d >= 13) return { ym: ymShift(ym, -1), key: 'zp' };
  return { ym: ymShift(ym, -1), key: 'avans' };
}

/** Первый и последний день периода (включительно) и день выплаты. */
export function bounds({ ym, key }: Period): { start: string; end: string } {
  const next = ymShift(ym, 1);
  return key === 'avans' ? { start: dayOf(ym, 28), end: dayOf(next, 12) } : { start: dayOf(next, 13), end: dayOf(next, 27) };
}
export const nextPeriod = (p: Period): Period => (p.key === 'avans' ? { ym: p.ym, key: 'zp' } : { ym: ymShift(p.ym, 1), key: 'avans' });
export const prevPeriod = (p: Period): Period => (p.key === 'zp' ? { ym: p.ym, key: 'avans' } : { ym: ymShift(p.ym, -1), key: 'zp' });
export const samePeriod = (a: Period, b: Period) => a.ym === b.ym && a.key === b.key;

export const planRef = (p: Period, rowId: string) => `${p.ym}:${p.key}:${rowId}`;
export const incomeRef = (p: Period) => `${p.ym}:${p.key}:income`;

/** Сколько стоит строка: оплаченная — по факту, неоплаченная — по плану. */
export const rowCost = (r: PlanRow) => (r.paid ? r.paid_sum ?? r.sum : r.sum);
const total = <T,>(list: T[], f: (x: T) => number) => list.reduce((s, x) => s + (Number(f(x)) || 0), 0);
const daysBetween = (a: string, b: string) => Math.round((parseIso(b).getTime() - parseIso(a).getTime()) / 864e5) + 1;

export type Summary = {
  period: Period; start: string; end: string;
  expected: number; received: boolean; extra: number; income: number;
  rows: PlanRow[]; planned: number; paid: number; left: number; fromReserve: number;
  spent: number; saved: number; free: number;
  days: number; daysLeft: number; perDay: number;
};

/** Итог периода: доход, платежи, траты и сколько можно тратить в день. */
export function summarize(month: MoneyMonth | null | undefined, p: Period, expenses: Expense[], incomes: Income[], today: string, expectedOverride?: number): Summary {
  const { start, end } = bounds(p);
  const inRange = (d: string) => d >= start && d <= end;
  const rows = month?.plan[p.key] ?? [];
  const expected = expectedOverride ?? (Number(month?.income[p.key]) || 0);
  const received = !!month?.got[p.key];
  // «live:…» — часть премии, отданная на жизнь: считается в деньгах периода.
  const extra = total(incomes.filter((i) => i.target === 'live' && (!i.plan_ref || i.plan_ref.startsWith('live:')) && inRange(i.got_on)), (i) => i.amount);
  // «Из резерва» остался только у платежей, оплаченных так раньше; неоплаченные платятся из выплаты, как все.
  const viaReserve = (r: PlanRow) => !!r.reserve && r.paid;
  const own = rows.filter((r) => !viaReserve(r));
  const planned = total(own, rowCost);
  const paid = total(own.filter((r) => r.paid), rowCost);
  const fromReserve = total(rows.filter(viaReserve), rowCost);
  const spent = total(expenses.filter((e) => e.kind === 'spend' && inRange(e.spent_on)), (e) => e.amount);
  const saved = total(expenses.filter((e) => e.kind === 'saving' && inRange(e.spent_on)), (e) => e.amount);
  const income = expected + extra;
  const free = income - planned - spent - saved;
  const days = daysBetween(start, end);
  const daysLeft = today < start ? days : today > end ? 0 : daysBetween(today, end);
  const perDay = free > 0 && daysLeft > 0 ? free / daysLeft : 0;
  return { period: p, start, end, expected, received, extra, income, rows, planned, paid, left: planned - paid, fromReserve, spent, saved, free, days, daysLeft, perDay };
}

/** Резерв — отдельная копилка: всё, что туда отложено, минус взятое обратно и оплаченное из него раньше. */
export function reserveState(months: MoneyMonth[], incomes: Income[]) {
  const moves = incomes.filter((i) => i.target === 'reserve');
  const put = total(moves.filter((i) => Number(i.amount) > 0), (i) => i.amount);
  const taken = Math.abs(total(moves.filter((i) => Number(i.amount) < 0), (i) => i.amount));
  let paidFrom = 0;
  for (const m of months) for (const k of ['avans', 'zp'] as const) for (const r of m.plan[k] || []) if (r.reserve && r.paid) paidFrom += rowCost(r);
  return { put, taken, paidFrom, balance: put - taken - paidFrom };
}

/** План следующего месяца: те же суммы выплат и платежи, кроме разовых. */
export function monthFrom(prev: MoneyMonth | null | undefined, ym: string): MoneyMonth {
  // id строк сохраняются: иначе будущий месяц, который ещё не записан в базу, при каждом показе получал бы новые id,
  // и правка или удаление строки не находили бы её.
  // Строки долгов не копируются: их по графику (со своей суммой в каждом месяце) ставит раздел «Долги».
  const copy = (rows?: PlanRow[]) => (rows || []).filter((r) => !r.once && !r.debt).map((r) => ({ id: r.id, name: r.name, sum: r.sum, cat: r.cat, paid: false, ...(r.note ? { note: r.note } : {}) }));
  return { ym, income: {}, got: {}, plan: { avans: copy(prev?.plan.avans), zp: copy(prev?.plan.zp) } };
}

export const todayPeriod = (today = iso(new Date())) => periodOf(today);

/** Сколько сейчас на карте. Точка отсчёта — сумма, которую ты вписала сама («Поправить»), дальше органайзер
 *  прибавляет и вычитает всё, что записано после неё:
 *  + пришедшие выплаты, доходы, премии и отпускные (по факту прихода), взятое из резерва;
 *  − траты, оплаченные платежи, отложенное в резерв и копилки (кроме оплаченного прямо из резерва).
 *  Части премии «на жизнь» не прибавляются второй раз: премия уже вся на карте. */
// base — сумма всех движений по карте в момент сверки. Баланс = вписанная сумма + (движения сейчас − base):
// так учитывается и новое, и удалённое или исправленное старое (сняла галочку с давно оплаченного — деньги вернулись).
export type CardAnchor = { amount: number; at: string; base?: number };
export function cardMove(x: { kind: 'income'; i: Income } | { kind: 'expense'; e: Expense }): number {
  if (x.kind === 'expense') return x.e.from_reserve ? 0 : -Number(x.e.amount);
  const i = x.i, amt = Number(i.amount);
  if (i.target === 'live') return i.source === TRANSFER && i.plan_ref?.startsWith('live:') ? 0 : amt;
  // Строка премии «в резерв»: деньги уходят с карты в резерв.
  if (i.target === 'reserve' && i.source === TRANSFER && i.plan_ref?.startsWith('prem:')) return -amt;
  return 0;
}
/** Сумма всех движений по карте за всё время. */
export function cardTotal(incomes: Income[], expenses: Expense[]) {
  let t = 0;
  for (const i of incomes) t += cardMove({ kind: 'income', i });
  for (const e of expenses) t += cardMove({ kind: 'expense', e });
  return Math.round(t * 100) / 100;
}

export function cardBalance(anchor: CardAnchor | null | undefined, incomes: Income[], expenses: Expense[]): number | null {
  if (!anchor) return null;
  if (anchor.base !== undefined) return Math.round((anchor.amount + cardTotal(incomes, expenses) - anchor.base) * 100) / 100;
  // Старая сверка (без base) — по времени записи.
  const t0 = Date.parse(anchor.at);
  const after = (c: string) => !c || Date.parse(c) > t0;
  let b = anchor.amount;
  for (const i of incomes) if (after(i.created_at)) b += cardMove({ kind: 'income', i });
  for (const e of expenses) if (after(e.created_at)) b += cardMove({ kind: 'expense', e });
  return Math.round(b * 100) / 100;
}
