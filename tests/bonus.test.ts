import { describe, expect, it, vi } from 'vitest';
import { findPayoff, payOffDebt, undoPayoff } from '../src/lib/debts';
import { moveRowTo, payRow, unpayRow } from '../src/lib/moneyActions';
import { expectedIncomes, moveBonusRow, moveDebtRowToBonus, moveRowToBonus, confirmBonus, payBonusRow, saveBonus, TO_LIVE, TO_RESERVE, unpayBonusRow, type Bonus } from '../src/lib/bonus';
import { reserveState, summarize } from '../src/lib/money';
import type { Expense, Income, MoneyMonth, Settings } from '../src/lib/types';

vi.mock('../src/lib/dates', async (orig) => ({ ...(await orig<typeof import('../src/lib/dates')>()), todayIso: () => '2026-12-24' }));

type Row = Record<string, unknown>;
function fakeStore(settings: Settings, months: MoneyMonth[] = []) {
  const db = { money_months: months, incomes: [] as Income[], expenses: [] as Expense[] };
  let st = settings;
  const match = (r: Row, m: Row) => Object.entries(m).every(([k, v]) => r[k] === v);
  const s = {
    get money_months() { return db.money_months; }, get incomes() { return db.incomes; }, get expenses() { return db.expenses; },
    get settings() { return st; },
    settingsNow: () => st,
    saveSettings: async (p: Partial<Settings>) => { st = { ...st, ...p }; },
    snapshot: () => db,
    upsert: async (_t: string, row: MoneyMonth) => { db.money_months = [...db.money_months.filter((m) => m.ym !== row.ym), row]; },
    update: async (t: 'incomes' | 'expenses', m: Row, patch: Row) => { (db[t] as Row[]) = (db[t] as Row[]).map((r) => (match(r, m) ? { ...r, ...patch } : r)); },
    remove: async (t: 'incomes' | 'expenses', m: Row) => { (db[t] as Row[]) = (db[t] as Row[]).filter((r) => !match(r, m)); },
    insert: async (t: 'incomes' | 'expenses', row: Row) => { const r = { id: String(Math.random()), created_at: '', ...row }; (db[t] as Row[]).push(r); return r; },
  };
  return { s: s as never, db, st: () => st };
}

describe('премия', () => {
  it('распределение: погасить долг, в резерв, на жизнь, подарки', async () => {
    const debt = { id: 'oz', name: 'Озон', balance: 62739, balanceAt: '2026-12-16', payment: 12226, rate: null, key: 'avans' as const, inPlan: true, firstYm: '2027-01' };
    const months: MoneyMonth[] = ['2026-11', '2026-12', '2027-01'].map((ym) => ({ ym, income: {}, got: {}, plan: { avans: ym === '2026-11' ? [] : [{ id: 'debt-oz', name: 'Озон', sum: 12226, cat: 'Кредиты', paid: false, debt: 'oz' }] } }));
    const { s, db, st } = fakeStore({ debts: [debt] }, months);
    const b: Bonus = { id: 'b1', name: 'Премия', date: '2026-12-24', amount: 150000, rows: [
      { id: 'r1', name: 'Озон — погасить', sum: 62739, cat: 'Кредиты', paid: false, debt: 'oz' },
      { id: 'r2', name: 'Вклад ГПБ', sum: 40000, cat: TO_RESERVE, paid: false },
      { id: 'r3', name: 'На конец января', sum: 17261, cat: TO_RESERVE, paid: false },
      { id: 'r4', name: 'Подарки', sum: 30000, cat: TO_LIVE, paid: false },
    ] };
    await saveBonus(s, b);
    await confirmBonus(s, st().bonuses![0], 150000);
    for (const r of b.rows) await payBonusRow(s, st().bonuses![0], st().bonuses![0].rows.find((x) => x.id === r.id)!);

    expect(st().debts![0]).toMatchObject({ balance: 0, closed: true });
    expect(db.money_months.flatMap((m) => m.plan.avans || []).filter((r) => r.debt === 'oz' && !r.paid)).toEqual([]);
    expect(reserveState(db.money_months, db.incomes).balance).toBe(57261);
    // В текущих деньгах периода 13–27 декабря — только «на жизнь», сама премия не раздувает «в день».
    const sm = summarize(db.money_months.find((m) => m.ym === '2026-11'), { ym: '2026-11', key: 'zp' }, db.expenses, db.incomes, '2026-12-24');
    expect(sm.extra).toBe(30000);
    expect(db.expenses.map((e) => [e.what, e.amount])).toEqual([['Озон — погасить', 62739]]);
    expect(st().bonuses![0].rows.every((r) => r.paid)).toBe(true);
    expect(st().bonuses![0].got).toBe(true);

    // Сняли галочку с погашения — долг вернулся, расход убран.
    await unpayBonusRow(s, st().bonuses![0], st().bonuses![0].rows[0]);
    expect(st().debts![0]).toMatchObject({ balance: 62739, closed: false });
    expect(db.expenses).toEqual([]);
  });

  it('погашение из «Долгов» отменяется — и кнопкой, и галочкой в плане', async () => {
    const debt = { id: 'oz', name: 'Озон', balance: 62739, balanceAt: '2026-12-16', payment: 12226, rate: null, key: 'avans' as const, inPlan: true, firstYm: '2027-01' };
    const months: MoneyMonth[] = ['2026-11', '2026-12', '2027-01'].map((ym) => ({ ym, income: {}, got: {}, plan: { avans: ym === '2026-11' ? [] : [{ id: 'debt-oz', name: 'Озон', sum: 12226, cat: 'Кредиты', paid: false, debt: 'oz' }] } }));
    const { s, db, st } = fakeStore({ debts: [debt] }, months);
    const future = () => db.money_months.flatMap((m) => m.plan.avans || []).filter((r) => r.id === 'debt-oz' && !r.paid).length;
    expect(future()).toBe(2);

    await payOffDebt(s, st().debts![0], 60000);
    expect(st().debts![0]).toMatchObject({ balance: 0, closed: true });
    expect(future()).toBe(0);
    expect(db.expenses.map((e) => e.amount)).toEqual([60000]);
    expect(findPayoff(s, st().debts![0])?.row.paid_sum).toBe(60000);

    // Кнопка «Отменить погашение»
    await undoPayoff(s, st().debts![0]);
    expect(st().debts![0]).toMatchObject({ balance: 62739, closed: false });
    expect(future()).toBe(6); // 62 739 по 12 226 — шесть платежей по графику, январь–июнь
    expect(db.expenses).toEqual([]);
    expect(findPayoff(s, st().debts![0])).toBeNull();

    // Ещё раз погасила и сняла галочку со строки в плане — то же самое.
    await payOffDebt(s, st().debts![0], 60000);
    const f = findPayoff(s, st().debts![0])!;
    await unpayRow(s, { ym: f.ym, key: f.key }, f.row);
    expect(st().debts![0]).toMatchObject({ balance: 62739, closed: false });
    expect(db.expenses).toEqual([]);
    expect(db.money_months.flatMap((m) => [...(m.plan.avans || []), ...(m.plan.zp || [])]).some((r) => r.id === 'payoff-oz')).toBe(false);
  });

  it('обычный платёж по долгу: остаток уменьшается и возвращается', async () => {
    const debt = { id: 'oz', name: 'Озон', balance: 62739, balanceAt: '2026-12-16', payment: 12226, rate: null, key: 'avans' as const, inPlan: true, firstYm: '2027-01' };
    const row = { id: 'debt-oz', name: 'Озон', sum: 12226, cat: 'Кредиты', paid: false, debt: 'oz' };
    const { s, db, st } = fakeStore({ debts: [debt] }, [{ ym: '2026-12', income: {}, got: {}, plan: { avans: [row] } }]);
    await payRow(s, { ym: '2026-12', key: 'avans' }, row);
    expect(st().debts![0].balance).toBe(50513);
    await unpayRow(s, { ym: '2026-12', key: 'avans' }, db.money_months[0].plan.avans![0]);
    expect(st().debts![0].balance).toBe(62739);
    expect(db.money_months[0].plan.avans![0]).toMatchObject({ paid: false, debt: 'oz' });
  });

  it('отпускные из графика — такая же карточка поступления, сначала всё в резерв', async () => {
    const payroll = { oklad: 98000, northPct: 60, ndflPct: 13, npo: 0, hoursMonThu: 8.2, hoursFri: 7.2, avgDaily: 3000, vacations: [{ start: '2027-04-05', end: '2027-04-18' }] };
    const { s, db, st } = fakeStore({ payroll });
    const list = expectedIncomes({ settings: st(), incomes: db.incomes });
    expect(list).toHaveLength(1);
    const v = list[0];
    expect(v).toMatchObject({ kind: 'vacation', date: '2027-04-01', name: 'Отпускные 05.04–18.04', amount: 36540 });
    expect(v.rows).toEqual([{ id: 'reserve', name: 'Отложить', sum: 36540, cat: TO_RESERVE, paid: false }]);

    await confirmBonus(s, v, 36540);
    expect(db.incomes[0]).toMatchObject({ source: 'Отпускные', amount: 36540, target: 'live' });
    const saved = expectedIncomes({ settings: st(), incomes: db.incomes });
    expect(saved).toHaveLength(1); // сохранённая карточка заменила расчётную, без дубля
    await payBonusRow(s, saved[0], saved[0].rows[0]);
    expect(reserveState(db.money_months, db.incomes).balance).toBe(36540);

    // Отпуск убрали из графика — не тронутая карточка исчезает; пришедшая остаётся.
    expect(expectedIncomes({ settings: { ...st(), payroll: { ...payroll, vacations: [] } }, incomes: db.incomes })).toHaveLength(1);
  });

  it('отпускные, записанные раньше обычным доходом, второй раз не появляются', () => {
    const payroll = { oklad: 98000, northPct: 60, ndflPct: 13, npo: 0, hoursMonThu: 8.2, hoursFri: 7.2, avgDaily: 3000, vacations: [{ start: '2026-08-10', end: '2026-08-23' }] };
    const incomes = [{ id: '1', what: 'Отпускные', amount: 36000, source: 'Отпускные', got_on: '2026-08-06', target: 'reserve', created_at: '' }] as Income[];
    expect(expectedIncomes({ settings: { payroll }, incomes })).toEqual([]);
  });

  it('платить с выплаты другого месяца — разово туда, у постоянного платежа там своя строка остаётся', async () => {
    const kv = { id: 'kv', name: 'Квартплата', sum: 9000, cat: 'Дом', paid: false };
    const months: MoneyMonth[] = [{ ym: '2026-12', income: {}, got: {}, plan: { zp: [kv] } }, { ym: '2027-01', income: {}, got: {}, plan: { avans: [kv] } }];
    const { s, db } = fakeStore({}, months);
    await moveRowTo(s, { ym: '2026-12', key: 'zp' }, kv, { ym: '2027-01', key: 'avans' });
    const dec = db.money_months.find((m) => m.ym === '2026-12')!, jan = db.money_months.find((m) => m.ym === '2027-01')!;
    expect(dec.plan.zp).toEqual([]);
    expect(jan.plan.avans!.map((r) => [r.id, r.once ?? false])).toEqual([['kv', false], ['kv-2026-12zp', true]]);
    // Та же выплата месяца — обычный перенос аванс ↔ зарплата.
    await moveRowTo(s, { ym: '2027-01', key: 'avans' }, jan.plan.avans![0], { ym: '2027-01', key: 'zp' });
    expect(db.money_months.find((m) => m.ym === '2027-01')!.plan.zp!.map((r) => r.id)).toEqual(['kv']);
  });

  it('платёж можно перенести в премию: из выплаты уходит, в карточке премии появляется строкой', async () => {
    const kv = { id: 'kv', name: 'Квартплата', sum: 9000, cat: 'Дом', paid: false };
    const { s, db, st } = fakeStore({ bonuses: [{ id: 'b', name: 'Доплата', date: '2026-12-29', amount: 25474, rows: [] }] }, [{ ym: '2026-12', income: {}, got: {}, plan: { avans: [kv] } }]);
    await moveRowToBonus(s, { ym: '2026-12', key: 'avans' }, kv, st().bonuses![0]);
    expect(db.money_months[0].plan.avans).toEqual([]);
    expect(st().bonuses![0].rows).toEqual([{ id: 'kv-2026-12avans', name: 'Квартплата', sum: 9000, cat: 'Дом', paid: false }]);
  });

  it('покупку из премии можно перенести на аванс (разовым платежом) или в другую премию', async () => {
    const gift = { id: 'g', name: 'Подарок Мите', sum: 22800, cat: 'Подарки и помощь', paid: false };
    const { s, db, st } = fakeStore({ bonuses: [{ id: 'b1', name: 'Премия', date: '2026-12-24', amount: 163000, rows: [gift] }, { id: 'b2', name: 'Доплата', date: '2026-12-29', amount: 25474, rows: [] }] });
    await moveBonusRow(s, st().bonuses![0], gift, { bonus: st().bonuses![1] });
    expect(st().bonuses![0].rows).toEqual([]);
    expect(st().bonuses![1].rows.map((r) => r.name)).toEqual(['Подарок Мите']);
    await moveBonusRow(s, st().bonuses![1], st().bonuses![1].rows[0], { period: { ym: '2026-12', key: 'avans' } });
    expect(st().bonuses![1].rows).toEqual([]);
    expect(db.money_months[0].plan.avans).toEqual([{ ...gift, once: true }]);
  });

  it('один платёж кредита — из премии: из выплаты уходит, не возвращается при пересчёте, галочка уменьшает остаток, «вернуть» ставит обратно', async () => {
    const debt = { id: 'cr', name: 'Кредит', balance: 30000, balanceAt: '2026-12-01', payment: 10000, rate: null, key: 'zp' as const, inPlan: true, firstYm: '2027-01', dueDay: 16, lead: 0 };
    const row = { id: 'debt-cr', name: 'Кредит', sum: 10000, cat: 'Кредиты', paid: false, debt: 'cr' };
    const months: MoneyMonth[] = [{ ym: '2026-12', income: {}, got: {}, plan: { zp: [row] } }, { ym: '2027-01', income: {}, got: {}, plan: {} }];
    const { s, db, st } = fakeStore({ debts: [debt], bonuses: [{ id: 'b', name: 'Премия', date: '2026-12-24', amount: 163000, got: true, rows: [] }] }, months);
    const inZp = () => db.money_months.find((m) => m.ym === '2026-12')!.plan.zp!.filter((r) => r.id === 'debt-cr').length;
    await moveDebtRowToBonus(s, { ym: '2026-12', key: 'zp' }, row, st().bonuses![0], '2027-01');
    expect(inZp()).toBe(0);
    expect(st().debts![0].moved).toEqual({ '2027-01': 'b' });
    expect(st().bonuses![0].rows[0]).toMatchObject({ debt: 'cr', payoff: false, pay_ym: '2027-01', sum: 10000 });
    // Пересчёт кредита (например, правка) январский платёж в зарплату 13 января не возвращает.
    const { saveDebt } = await import('../src/lib/debts');
    await saveDebt(s, st().debts![0]);
    expect(inZp()).toBe(0);
    // Галочка в премии: расход и остаток меньше, кредит не закрыт.
    await payBonusRow(s, st().bonuses![0], st().bonuses![0].rows[0]);
    expect(st().debts![0]).toMatchObject({ balance: 20000 });
    expect(st().debts![0].closed).toBeFalsy();
    await unpayBonusRow(s, st().bonuses![0], st().bonuses![0].rows[0]);
    expect(st().debts![0].balance).toBe(30000);
    // «Вернуть в выплату по графику» — строка снова в зарплате 13 января.
    await moveBonusRow(s, st().bonuses![0], st().bonuses![0].rows[0], { back: true });
    expect(st().bonuses![0].rows).toEqual([]);
    expect(st().debts![0].moved).toEqual({});
    expect(inZp()).toBe(1);
  });
});
