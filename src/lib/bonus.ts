// Поступления сверх аванса и зарплаты — премии и отпускные: своя карточка в «Плане» — сколько ждём, пришло ли, и как распределить.
// Отпускные появляются сами из графика отпусков (сначала всё «в резерв», как раньше) — их можно распределить так же, как премию.
// Деньги премии — отдельный котёл: в «можно тратить в день» попадает только то, что отдано «на жизнь».
// Строка распределения:
//  • обычный платёж (категория) — при оплате расход;
//  • «Резерв» — при отметке уходит в копилку резерва;
//  • «На жизнь» — при отметке добавляется к деньгам текущего периода;
//  • debt — погасить долг полностью: долг закрывается, будущие платежи по нему исчезают.
import type { useStore } from './store';
import { money, parseIso, todayIso } from './dates';
import { vacationPayments } from './payroll';
import { TRANSFER, type Period } from './money';
import { saveMonth } from './moneyActions';
import { debtOnPay, debtOnUnpay, saveDebt, unpaidRow } from './debts';
import type { PlanRow } from './types';

type Store = ReturnType<typeof useStore>;
export type Bonus = { id: string; name: string; date: string; amount: number; got?: boolean; rows: PlanRow[]; kind?: 'bonus' | 'vacation'; vacStart?: string };
export const isVacation = (b: Bonus) => b.kind === 'vacation';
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
  if (!b.got) await store.insert('incomes', { what: b.name, amount, source: isVacation(b) ? 'Отпускные' : 'Премия', got_on: todayIso(), target: 'live', plan_ref: ref(b) });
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
  await releaseDebtMonth(store, row);
}

/** Платёж кредита за месяц вернулся из премии в график: снова встаёт в свою выплату. */
async function releaseDebtMonth(store: Store, row: PlanRow) {
  if (!row.debt || row.payoff !== false || !row.pay_ym) return;
  const d = (store.settingsNow().debts || []).find((x) => x.id === row.debt);
  if (!d?.moved?.[row.pay_ym]) return;
  const moved = { ...d.moved }; delete moved[row.pay_ym];
  await saveDebt(store, { ...d, moved });
}

/** Один платёж кредита (за месяц payYm) оплатить из премии или отпускных: из выплаты уходит, в карточке — строкой. */
export async function moveDebtRowToBonus(store: Store, p: Period, row: PlanRow, b: Bonus, payYm: string) {
  const d = (store.settingsNow().debts || []).find((x) => x.id === row.debt);
  if (!d) return;
  await saveMonth(store, p.ym, (m) => { m.plan[p.key] = (m.plan[p.key] || []).filter((r) => r.id !== row.id); });
  await saveDebt(store, { ...d, moved: { ...d.moved, [payYm]: b.id } });
  await saveBonusRow(store, b, { id: `${row.id}-${payYm}`, name: `${d.name} — платёж`, sum: row.sum, cat: 'Кредиты', paid: false, debt: d.id, payoff: false, pay_ym: payYm });
}

/** Отметить строку сделанной: платёж, перевод в резерв, на жизнь или погашение долга. */
export async function payBonusRow(store: Store, b: Bonus, row: PlanRow, sum = row.sum) {
  const day = todayIso();
  // Строка-долг в премии — всегда полное погашение (как «Погасить полностью» в «Долгах»).
  // Строка-долг: обычный платёж по кредиту (payoff: false) или полное погашение (по умолчанию).
  const extra = row.debt ? await debtOnPay(store, { ...row, payoff: row.payoff !== false }, sum) : {};
  if (row.cat === TO_RESERVE) await store.insert('incomes', { what: row.name, amount: sum, source: TRANSFER, got_on: day, target: 'reserve', plan_ref: ref(b, row.id) });
  else if (row.cat === TO_LIVE) await store.insert('incomes', { what: row.name, amount: sum, source: TRANSFER, got_on: day, target: 'live', plan_ref: liveRef(b, row.id) });
  else await store.insert('expenses', { what: row.name, amount: sum, category: row.debt ? 'Кредиты' : row.cat, wb: false, spent_on: day, kind: 'payment', plan_ref: ref(b, row.id), from_reserve: false });
  await saveBonusRow(store, b, { ...row, paid: true, paid_sum: sum, paid_on: day, ...extra });
}

export async function unpayBonusRow(store: Store, b: Bonus, row: PlanRow, save = true) {
  if (row.cat === TO_RESERVE) await store.remove('incomes', { plan_ref: ref(b, row.id) });
  else if (row.cat === TO_LIVE) await store.remove('incomes', { plan_ref: liveRef(b, row.id) });
  else await store.remove('expenses', { plan_ref: ref(b, row.id) });
  // Погашение снято — долг возвращается с прежним остатком.
  if (row.debt) await debtOnUnpay(store, { ...row, payoff: row.payoff !== false });
  if (save) await saveBonusRow(store, b, unpaidRow(row));
}

const dm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

/** Все ожидаемые поступления: сохранённые премии и отпускные + отпускные из графика, которых ещё нет в списке.
 *  Отпускные, уже записанные обычным доходом (как раньше), второй раз не показываются. */
export function expectedIncomes(store: Pick<Store, 'settings' | 'incomes'>): Bonus[] {
  const saved = store.settings.bonuses || [];
  const pr = store.settings.payroll;
  const vacs = pr ? vacationPayments(pr) : [];
  const starts = new Set((pr?.vacations || []).map((v) => v.start));
  const plain = (date: string) => store.incomes.some((i) => i.source === 'Отпускные' && !i.plan_ref && Math.abs(parseIso(i.got_on).getTime() - parseIso(date).getTime()) <= 10 * 864e5);
  // Отпуск убрали из графика, а карточку не трогали — не показываем.
  const shown = saved.filter((b) => !isVacation(b) || b.got || b.rows.some((r) => r.paid) || starts.has(b.vacStart || ''));
  const virtual: Bonus[] = vacs.filter((v) => !saved.some((b) => b.vacStart === v.vacation.start) && !plain(v.date)).map((v) => {
    const amount = Math.round(v.amount);
    return { id: `vac-${v.vacation.start}`, kind: 'vacation', vacStart: v.vacation.start, name: `Отпускные ${dm(v.vacation.start)}${v.vacation.end !== v.vacation.start ? '–' + dm(v.vacation.end) : ''}`, date: v.date, amount,
      rows: [{ id: 'reserve', name: 'Отложить', sum: amount, cat: TO_RESERVE, paid: false }] };
  });
  return [...shown, ...virtual].sort((a, b) => a.date.localeCompare(b.date));
}

/** Заплатить платёж из премии или отпускных: строка уходит из выплаты в карточку поступления (только этот раз). */
export async function moveRowToBonus(store: Store, p: Period, row: PlanRow, b: Bonus) {
  await saveMonth(store, p.ym, (m) => { m.plan[p.key] = (m.plan[p.key] || []).filter((r) => r.id !== row.id); });
  await saveBonusRow(store, b, { id: `${row.id}-${p.ym}${p.key}`, name: row.name, sum: row.sum, cat: row.cat, paid: false, ...(row.note ? { note: row.note } : {}) });
}

/** Строку премии (платёж или покупку) оплатить из другого: из аванса/зарплаты — встаёт туда разовым платежом,
 *  из другой премии или отпускных — переходит в их карточку. */
export async function moveBonusRow(store: Store, b: Bonus, row: PlanRow, to: { period: Period } | { bonus: Bonus } | { back: true }) {
  if (row.paid) return;
  const cur = list(store).find((x) => x.id === b.id) || b;
  await saveBonus(store, { ...cur, rows: cur.rows.filter((r) => r.id !== row.id) });
  // Платёж кредита: в другую премию — вместе с отметкой в кредите; иначе — обратно в график кредита.
  if (row.debt && row.payoff === false) {
    if ('bonus' in to) {
      const d = (store.settingsNow().debts || []).find((x) => x.id === row.debt);
      if (d && row.pay_ym) await saveDebt(store, { ...d, moved: { ...d.moved, [row.pay_ym]: to.bonus.id } });
      await saveBonusRow(store, to.bonus, row);
    } else await releaseDebtMonth(store, row);
    return;
  }
  if ('back' in to) return;
  const moved: PlanRow = { id: row.id, name: row.name, sum: row.sum, cat: row.cat, paid: false, ...(row.note ? { note: row.note } : {}) };
  if ('bonus' in to) await saveBonusRow(store, to.bonus, moved);
  else await saveMonth(store, to.period.ym, (m) => { m.plan[to.period.key] = [...(m.plan[to.period.key] || []).filter((r) => r.id !== row.id), { ...moved, once: true }]; });
}

/** Подсказка в списке: сумма поступления и сколько ещё не распределено. */
export const bonusHint = (b: Bonus) => { const f = bonusSummary(b).free; return `${b.got ? '' : '≈'}${money(b.amount)}, ${f < 0 ? `не хватает ${money(-f)}` : `не распределено ${money(f)}`}`; };
