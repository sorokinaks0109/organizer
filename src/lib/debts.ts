// Долги и кредиты: актуальный остаток, ежемесячный платёж, график погашения и строка в плане платежей.
// Хранятся в настройках (settings.debts). Оплата строки в «Деньгах» уменьшает остаток сама.
import type { useStore } from './store';
import { bounds, periodOf, planRef, prevPeriod, type PayKey, type Period } from './money';
import { todayIso, ymShift } from './dates';
import { monthOrNew, saveMonth } from './moneyActions';
import type { PlanRow } from './types';

type Store = ReturnType<typeof useStore>;
export type Debt = {
  id: string; name: string;
  balance: number;          // актуальный остаток долга
  balanceAt: string;        // когда остаток введён или пересчитан
  payment: number;          // платёж в месяц
  rate?: number | null;     // ставка, % годовых (если есть) — для графика
  key: PayKey;              // с какой выплаты платится
  firstYm?: string;         // месяц первого платежа (календарный, когда деньги уходят)
  dueDay?: number;          // до какого числа месяца внести платёж (по графику банка)
  lead?: number;            // с какой выплаты: 0 — ближайшая до срока, 1 — предыдущая и т. д.
  moved?: Record<string, string>; // платёж месяца (ключ — месяц платежа) платится из премии или отпускных (id карточки)
  amounts?: Record<string, number>; // свой платёж в отдельные месяцы (ключ — месяц платежа)
  inPlan?: boolean;         // вписан в предстоящие платежи
  closed?: boolean;
  note?: string;
};
export type DebtRow = { ym: string; payment: number; interest: number; principal: number; left: number };

export const debtRowId = (d: Pick<Debt, 'id'>) => 'debt-' + d.id;
const r2 = (x: number) => Math.round(x * 100) / 100;

/** Сколько из платежа идёт в счёт долга (остальное — проценты за месяц). */
export function principalOf(d: Pick<Debt, 'balance' | 'rate'>, paid: number) {
  const interest = d.rate ? r2(d.balance * d.rate / 1200) : 0;
  return Math.max(0, r2(paid - interest));
}

/** Месяц плана, из которого платится платёж месяца payYm.
 *  Выплата берётся последняя такая (аванс 28-го или зарплата 13-го), что приходит не позже срока платежа dueDay.
 *  Без срока — как раньше: аванс 28-го того же месяца, зарплата 13-го (расчёт за прошлый месяц). */
export function planYmOf(payYm: string, key: PayKey, dueDay?: number) {
  if (key === 'avans') return dueDay === undefined || dueDay >= 28 ? payYm : ymShift(payYm, -1);
  return dueDay === undefined || dueDay >= 13 ? ymShift(payYm, -1) : ymShift(payYm, -2);
}
export function payYmOf(planYm: string, key: PayKey, dueDay?: number) {
  if (key === 'avans') return dueDay === undefined || dueDay >= 28 ? planYm : ymShift(planYm, 1);
  return dueDay === undefined || dueDay >= 13 ? ymShift(planYm, 1) : ymShift(planYm, 2);
}

/** Выплаты, которые приходят не позже срока платежа месяца payYm (без срока — до конца месяца), ближайшая первой. */
export function payoutsBefore(payYm: string, dueDay: number | undefined, n = 4): Period[] {
  const last = new Date(Number(payYm.slice(0, 4)), Number(payYm.slice(5, 7)), 0).getDate();
  let q = periodOf(`${payYm}-${String(Math.min(dueDay ?? 31, last)).padStart(2, '0')}`);
  const out: Period[] = [];
  for (let i = 0; i < n; i++) { out.push(q); q = prevPeriod(q); }
  return out;
}

/** Из какой выплаты платится платёж месяца payYm по этому долгу. */
export function planPeriodOf(d: Pick<Debt, 'key' | 'dueDay' | 'lead'>, payYm: string): Period {
  if (d.lead !== undefined) return payoutsBefore(payYm, d.dueDay, d.lead + 1)[d.lead];
  return { ym: planYmOf(payYm, d.key, d.dueDay), key: d.key };
}

/** Обратно: платёж какого месяца стоит в выплате p. */
export function payYmOfDebt(d: Pick<Debt, 'key' | 'dueDay' | 'lead'>, p: Period): string {
  for (let i = 0; i < 4; i++) { const ym = ymShift(p.ym, i); const q = planPeriodOf(d, ym); if (q.ym === p.ym && q.key === p.key) return ym; }
  return payYmOf(p.ym, p.key, d.dueDay);
}

/** Список «с какой выплаты» для платежа месяца payYm: выплаты до срока с датами, ближайшая первой. */
export function payoutOptions(payYm: string, dueDay: number | undefined, payDayOf: (nominal: string) => string, n = 4) {
  return payoutsBefore(payYm, dueDay, n).map((q, lead) => ({ ...q, planYm: q.ym, lead, date: payDayOf(bounds(q).start) }));
}

/** Какой пункт списка выбран сейчас (у старых долгов — по «аванс/зарплата»). */
export const leadOf = (d: Pick<Debt, 'key' | 'dueDay' | 'lead'>, payYm: string) => {
  if (d.lead !== undefined) return d.lead;
  const q = planPeriodOf(d, payYm);
  return Math.max(0, payoutsBefore(payYm, d.dueDay).findIndex((x) => x.ym === q.ym && x.key === q.key));
};

/** График по месяцам платежа, пока остаток не станет нулём (не больше 20 лет). Первый месяц — fromYm. */
export function schedule(d: Pick<Debt, 'balance' | 'payment' | 'rate' | 'amounts'>, fromYm: string): DebtRow[] {
  const out: DebtRow[] = [];
  let left = d.balance;
  for (let i = 0; left > 0.009 && i < 240; i++) {
    const ym = ymShift(fromYm, i);
    const interest = d.rate ? r2(left * d.rate / 1200) : 0;
    const want = d.amounts?.[ym] ?? d.payment;
    if (want <= interest && !d.amounts?.[ym]) break; // платёж не покрывает проценты — долг не гасится
    const payment = Math.max(0, Math.min(want, r2(left + interest)));
    const principal = r2(payment - interest);
    left = Math.max(0, r2(left - principal));
    out.push({ ym, payment, interest, principal, left });
  }
  return out;
}

/** С какого месяца платежа считать график: не раньше первого платежа и текущего месяца;
 *  если платёж этого месяца уже оплачен — со следующего. */
export function scheduleStart(store: Pick<Store, 'money_months'>, d: Pick<Debt, 'id' | 'key' | 'firstYm' | 'dueDay' | 'lead'>) {
  const today = todayIso(), now = today.slice(0, 7);
  if (d.firstYm && d.firstYm > now) return d.firstYm;
  // Срок платежа этого месяца уже прошёл — график со следующего месяца.
  if (d.dueDay && Number(today.slice(8, 10)) > d.dueDay) return ymShift(now, 1);
  const q = planPeriodOf(d, now);
  const row = (monthOrNew(store, q.ym).plan[q.key] || []).find((r) => r.id === debtRowId(d));
  return row?.paid ? ymShift(now, 1) : now;
}

/** Долги на этот момент — с учётом только что сохранённого в этом же действии. */
const debtsNow = (store: Store) => (store.settingsNow?.() ?? store.settings).debts || [];

async function saveDebts(store: Store, debts: Debt[]) { await store.saveSettings({ debts }); }

/** Строки долга — ровно в месяцах графика, со своей суммой в каждом; в остальных будущих месяцах строки нет.
 *  (Новые месяцы строки долга не копируют — их ставит только график.) */
async function putInPlan(store: Store, d: Debt) {
  const start = scheduleStart(store, d);
  // Платёж месяца, перенесённый в премию или отпускные, в выплату не ставится (в графике остаётся).
  const rows = new Map(schedule(d, start).filter((r) => !d.moved?.[r.ym]).map((r) => { const q = planPeriodOf(d, r.ym); return [q.ym, { key: q.key, sum: r.payment }] as const; }));
  // Текущие и будущие месяцы до первого платежа — без строки долга (если она туда попала раньше).
  const cur = periodOf(todayIso()).ym;
  const months = [...new Set([...rows.keys(), ...store.snapshot().money_months.map((m) => m.ym).filter((ym) => ym >= cur)])].sort();
  const id = debtRowId(d);
  for (const ym of months) {
    const sum = rows.get(ym)?.sum, key = rows.get(ym)?.key ?? d.key;
    const has = (['avans', 'zp'] as PayKey[]).some((k) => (monthOrNew(store.snapshot(), ym).plan[k] || []).some((r) => r.id === id));
    if (sum === undefined && !has) continue;
    await saveMonth(store, ym, (m) => {
      for (const k of ['avans', 'zp'] as PayKey[]) if (k !== key || sum === undefined) m.plan[k] = (m.plan[k] || []).filter((r) => r.id !== id || r.paid);
      if (sum === undefined) return;
      const list = m.plan[key] || [];
      const cur = list.find((r) => r.id === id);
      if (cur?.paid) return;
      const row: PlanRow = { id, name: d.name, sum, cat: 'Кредиты', paid: false, debt: d.id };
      m.plan[key] = cur ? list.map((r) => (r.id === id ? { ...r, name: d.name, sum } : r)) : [...list, row];
    });
  }
}

/** Сумма платежа в отдельный месяц (из графика или из строки плана). Совпадает с обычной — особая сумма убирается. */
export async function setDebtAmount(store: Store, debtId: string, payYm: string, sum: number) {
  const d = debtsNow(store).find((x) => x.id === debtId);
  if (!d) return;
  const amounts = { ...d.amounts };
  if (sum === d.payment) delete amounts[payYm]; else amounts[payYm] = sum;
  await saveDebt(store, { ...d, amounts });
}

/** Убрать неоплаченные строки долга из этого и следующих месяцев. */
async function dropFromPlan(store: Store, d: Debt) {
  const ym = periodOf(todayIso()).ym;
  for (const m of store.snapshot().money_months.filter((x) => x.ym >= ym && x.ym >= ymShift(ym, -1))) {
    if (!(['avans', 'zp'] as PayKey[]).some((k) => (m.plan[k] || []).some((r) => r.id === debtRowId(d) && !r.paid))) continue;
    await saveMonth(store, m.ym, (x) => { for (const k of ['avans', 'zp'] as PayKey[]) x.plan[k] = (x.plan[k] || []).filter((r) => r.id !== debtRowId(d) || r.paid); });
  }
}

export async function saveDebt(store: Store, d: Debt) {
  const list = debtsNow(store);
  const next = list.some((x) => x.id === d.id) ? list.map((x) => (x.id === d.id ? d : x)) : [...list, d];
  await saveDebts(store, next);
  if (d.inPlan && !d.closed) await putInPlan(store, d); else await dropFromPlan(store, d);
}

export async function deleteDebt(store: Store, d: Debt) {
  await saveDebts(store, debtsNow(store).filter((x) => x.id !== d.id));
  await dropFromPlan(store, d);
}

/** Платёж по долгу оплачен (или снят): остаток меняется на часть платежа без процентов. */
export async function debtPaid(store: Store, debtId: string, principal: number, sign: 1 | -1) {
  const d = debtsNow(store).find((x) => x.id === debtId);
  if (!d) return null;
  const balance = Math.max(0, r2(d.balance - sign * principal));
  const closed = balance <= 0.009;
  const next: Debt = { ...d, balance, balanceAt: todayIso(), closed };
  await saveDebts(store, debtsNow(store).map((x) => (x.id === d.id ? next : x)));
  if (closed && !d.closed) await dropFromPlan(store, next);
  return next;
}

/** График из банка целиком: суммы по месяцам, остаток = сумма всех платежей (проценты уже внутри), ставка не нужна. */
export async function applyBankSchedule(store: Store, d: Debt, rows: { ym: string; sum: number }[], payment: number) {
  if (!rows.length) return;
  const amounts: Record<string, number> = {};
  for (const r of rows) if (r.sum !== payment) amounts[r.ym] = r.sum;
  const balance = r2(rows.reduce((a, r) => a + r.sum, 0));
  await saveDebt(store, { ...d, balance, balanceAt: todayIso(), payment, rate: null, firstYm: rows[0].ym, amounts, inPlan: d.inPlan ?? true, closed: false });
}

/** Что оплата строки плана делает с долгом. Одна логика для «Денег», премии и «Долгов»:
 *  обычный платёж уменьшает остаток на часть без процентов, полное погашение (payoff) закрывает долг.
 *  Возвращает, что запомнить в строке, чтобы потом откатить. */
export async function debtOnPay(store: Store, row: PlanRow, sum: number): Promise<Partial<PlanRow>> {
  const d = row.debt ? debtsNow(store).find((x) => x.id === row.debt) : undefined;
  if (!d) return {};
  if (row.payoff) {
    await saveDebt(store, { ...d, balance: 0, balanceAt: todayIso(), closed: true });
    return { debt_principal: d.balance };
  }
  const principal = principalOf(d, sum);
  await debtPaid(store, d.id, principal, 1);
  return { debt_principal: principal };
}

/** Оплату сняли: долг возвращается — остаток как был, будущие платежи снова в плане. */
export async function debtOnUnpay(store: Store, row: PlanRow) {
  if (!row.debt || row.debt_principal === undefined) return;
  if (!row.payoff) { if (row.debt_principal) await debtPaid(store, row.debt, row.debt_principal, -1); return; }
  const d = debtsNow(store).find((x) => x.id === row.debt);
  if (d) await saveDebt(store, { ...d, balance: row.debt_principal, balanceAt: todayIso(), closed: false });
}

/** Строка снова «к оплате»: без суммы, даты и отметок оплаты. */
export function unpaidRow(r: PlanRow): PlanRow {
  const { paid_sum: _a, paid_on: _b, debt_principal: _c, ...rest } = r; void _a; void _b; void _c;
  return { ...rest, paid: false };
}

export const payoffRowId = (d: Pick<Debt, 'id'>) => `payoff-${d.id}`;

/** Досрочно погасила целиком: долг закрыт, будущие неоплаченные строки исчезают,
 *  в текущей выплате — одна оплаченная строка «полное погашение» и расход на эту сумму.
 *  Снять галочку с этой строки (или «Отменить погашение» в «Долгах») — долг вернётся. */
export async function payOffDebt(store: Store, d: Debt, amount: number) {
  const day = todayIso(), p = periodOf(day);
  const base: PlanRow = { id: payoffRowId(d), name: `${d.name} — полное погашение`, sum: amount, cat: 'Кредиты', paid: false, once: true, debt: d.id, payoff: true };
  const extra = await debtOnPay(store, base, amount);
  const row: PlanRow = { ...base, ...extra, paid: true, paid_sum: amount, paid_on: day };
  await saveMonth(store, p.ym, (m) => { m.plan[p.key] = [...(m.plan[p.key] || []).filter((r) => r.id !== row.id), row]; });
  await store.insert('expenses', { what: row.name, amount, category: 'Кредиты', wb: false, spent_on: day, kind: 'payment', plan_ref: planRef(p, row.id), from_reserve: false });
}

/** Где лежит оплаченная строка погашения долга (в плане месяца), если погашали из «Долгов». */
export function findPayoff(store: Store, d: Debt): { ym: string; key: PayKey; row: PlanRow } | null {
  for (const m of store.money_months) for (const key of ['avans', 'zp'] as PayKey[]) {
    const row = (m.plan[key] || []).find((r) => r.id === payoffRowId(d) && r.paid);
    if (row) return { ym: m.ym, key, row };
  }
  return null;
}

/** Отменить погашение из «Долгов»: строка и расход убираются, долг возвращается. */
export async function undoPayoff(store: Store, d: Debt) {
  const f = findPayoff(store, d);
  if (f) {
    await saveMonth(store, f.ym, (m) => { m.plan[f.key] = (m.plan[f.key] || []).filter((r) => r.id !== f.row.id); });
    await store.remove('expenses', { plan_ref: planRef({ ym: f.ym, key: f.key }, f.row.id) });
    await debtOnUnpay(store, f.row);
  } else await saveDebt(store, { ...d, closed: false });
}
