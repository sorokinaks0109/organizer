import { describe, expect, it, vi } from 'vitest';
import { findPayoff, payOffDebt, undoPayoff } from '../src/lib/debts';
import { payRow, unpayRow } from '../src/lib/moneyActions';
import { confirmBonus, payBonusRow, saveBonus, TO_LIVE, TO_RESERVE, unpayBonusRow, type Bonus } from '../src/lib/bonus';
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
});
