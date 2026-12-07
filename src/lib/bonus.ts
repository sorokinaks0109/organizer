// Премии и другие крупные выплаты: своя карточка в «Плане» — сколько ждём, пришла ли, и как распределить.
// Деньги премии — отдельный котёл: в «можно тратить в день» попадает только то, что отдано «на жизнь».
// Строка распределения:
//  • обычный платёж (категория) — при оплате расход;
//  • «Резерв» — при отметке уходит в копилку резерва;
//  • «На жизнь» — при отметке добавляется к деньгам текущего периода;
//  • debt — погасить долг полностью: долг закрывается, будущие платежи по нему исчезают.
import type { useStore } from './store';
import { todayIso } from './dates';
import { TRANSFER } from './money';
import { saveDebt } from './debts';
import type { PlanRow } from './types';

type Store = ReturnType<typeof useStore>;
export type Bonus = { id: string; name: string; date: string; amount: number; got?: boolean; rows: PlanRow[] };
export const TO_RESERVE = 'Резерв';
export const TO_LIVE = 'На жизнь';

const ref = (b: Bonus, rowId = 'income') => `prem:${b.id}:${rowId}`;
const liveRef = (b: Bonus, rowId: string) => `live:${ref(b, rowId)}`;

export function bonusSummary(b: Bonus) {
  const planned = b.rows.reduce((a, r) => a + (r.paid ? r.paid_sum ?? r.sum : r.sum), 0);
  const done = b.rows.filter((r) => r.paid).reduce((a, r) => a + (r.paid_sum ?? r.sum), 0);
  return { planned, done, free: b.amount - planned };
}

const list = (store: Store) => store.settingsNow().bonuses || [];

export async function saveBonus(store: Store, b: Bonus) {
  const all = list(store);
  await store.saveSettings({ bonuses: all.some((x) => x.id === b.id) ? all.map((x) => (x.id === b.id ? b : x)) : [...all, b] });
  // Пришедшая премия — в доходах на свою сумму.
  if (b.got) await store.update('incomes', { plan_ref: ref(b) }, { amount: b.amount, what: b.name });
}

export async function deleteBonus(store: Store, b: Bonus) {
  for (const r of b.rows) if (r.paid) await unpayBonusRow(store, b, r, false);
  if (b.got) await store.remove('incomes', { plan_ref: ref(b) });
  await store.saveSettings({ bonuses: list(store).filter((x) => x.id !== b.id) });
}

/** Премия пришла: сумма по факту — в доходы (источник «Премия»). */
export async function confirmBonus(store: Store, b: Bonus, amount: number) {
  if (!b.got) await store.insert('incomes', { what: b.name, amount, source: 'Премия', got_on: todayIso(), target: 'live', plan_ref: ref(b) });
  await saveBonus(store, { ...b, amount, got: true });
}

export async function unconfirmBonus(store: Store, b: Bonus) {
  await store.remove('incomes', { plan_ref: ref(b) });
  await saveBonus(store, { ...b, got: false });
}

const setRow = (b: Bonus, row: PlanRow): Bonus => ({ ...b, rows: b.rows.some((r) => r.id === row.id) ? b.rows.map((r) => (r.id === row.id ? row : r)) : [...b.rows, row] });

export async function saveBonusRow(store: Store, b: Bonus, row: PlanRow) {
  const cur = list(store).find((x) => x.id === b.id) || b;
  await saveBonus(store, setRow(cur, row));
}

export async function deleteBonusRow(store: Store, b: Bonus, row: PlanRow) {
  if (row.paid) await unpayBonusRow(store, b, row, false);
  const cur = list(store).find((x) => x.id === b.id) || b;
  await saveBonus(store, { ...cur, rows: cur.rows.filter((r) => r.id !== row.id) });
}

/** Отметить строку сделанной: платёж, перевод в резерв, на жизнь или погашение долга. */
export async function payBonusRow(store: Store, b: Bonus, row: PlanRow, sum = row.sum) {
  const day = todayIso();
  let prev: number | undefined;
  if (row.debt) {
    const d = (store.settingsNow().debts || []).find((x) => x.id === row.debt);
    if (d) { prev = d.balance; await saveDebt(store, { ...d, balance: 0, balanceAt: day, closed: true }); }
  }
  if (row.cat === TO_RESERVE) await store.insert('incomes', { what: row.name, amount: sum, source: TRANSFER, got_on: day, target: 'reserve', plan_ref: ref(b, row.id) });
  else if (row.cat === TO_LIVE) await store.insert('incomes', { what: row.name, amount: sum, source: TRANSFER, got_on: day, target: 'live', plan_ref: liveRef(b, row.id) });
  else await store.insert('expenses', { what: row.name, amount: sum, category: row.debt ? 'Кредиты' : row.cat, wb: false, spent_on: day, kind: 'payment', plan_ref: ref(b, row.id), from_reserve: false });
  await saveBonusRow(store, b, { ...row, paid: true, paid_sum: sum, paid_on: day, ...(prev !== undefined ? { debt_principal: prev } : {}) });
}

export async function unpayBonusRow(store: Store, b: Bonus, row: PlanRow, save = true) {
  if (row.cat === TO_RESERVE) await store.remove('incomes', { plan_ref: ref(b, row.id) });
  else if (row.cat === TO_LIVE) await store.remove('incomes', { plan_ref: liveRef(b, row.id) });
  else await store.remove('expenses', { plan_ref: ref(b, row.id) });
  // Погашение снято — долг возвращается с прежним остатком.
  if (row.debt && row.debt_principal !== undefined) {
    const d = (store.settingsNow().debts || []).find((x) => x.id === row.debt);
    if (d) await saveDebt(store, { ...d, balance: row.debt_principal, closed: false });
  }
  if (save) { const { paid_sum: _a, paid_on: _b, debt_principal: _c, ...rest } = row; void _a; void _b; void _c; await saveBonusRow(store, b, { ...rest, paid: false }); }
}
