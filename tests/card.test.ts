import { describe, expect, it } from 'vitest';
import { cardBalance, TRANSFER } from '../src/lib/money';
import type { Expense, Income } from '../src/lib/types';

const inc = (x: Partial<Income>): Income => ({ id: Math.random().toString(), what: '', amount: 0, source: 'Доход', got_on: '2026-12-24', created_at: '2026-12-24T10:00:00Z', target: 'live', plan_ref: null, wish_id: null, ...x });
const exp = (x: Partial<Expense>): Expense => ({ id: Math.random().toString(), what: '', amount: 0, category: 'Еда', wb: false, spent_on: '2026-12-24', created_at: '2026-12-24T10:00:00Z', kind: 'spend', plan_ref: null, from_reserve: false, ...x });

describe('баланс на карте', () => {
  it('без вписанной суммы — неизвестен', () => expect(cardBalance(undefined, [], [])).toBeNull());

  it('от вписанной суммы: премия пришла, раскидана; платёж оплачен; трата; старое не считается', () => {
    const anchor = { amount: 10000, at: '2026-12-24T09:00:00Z' };
    const incomes = [
      inc({ amount: 99999, created_at: '2026-12-20T10:00:00Z' }),                                    // до сверки — уже в сумме
      inc({ amount: 25474, source: 'Премия', plan_ref: 'prem:b1:income' }),                          // премия пришла: +
      inc({ amount: 5000, source: TRANSFER, target: 'live', plan_ref: 'live:prem:b1:r4' }),          // её часть «на жизнь»: не второй раз
      inc({ amount: 8000, source: TRANSFER, target: 'reserve', plan_ref: 'prem:b1:r2' }),            // её часть в резерв: −
      inc({ amount: 3000, source: TRANSFER, target: 'reserve' }),                                    // «Отложить» из текущих (расход ниже)
      inc({ amount: -2000, source: TRANSFER, target: 'reserve' }), inc({ amount: 2000, source: TRANSFER, target: 'live' }), // «Взять на жизнь»: +2000
      inc({ amount: 68208, source: 'Аванс', plan_ref: '2026-12:avans:income' }),                     // аванс пришёл: +
    ];
    const expenses = [
      exp({ amount: 12000, kind: 'payment', plan_ref: '2026-12:avans:kv' }),                         // квартплата: −
      exp({ amount: 3000, kind: 'saving', category: 'Резерв' }),                                     // в резерв: −
      exp({ amount: 4000, kind: 'payment', from_reserve: true }),                                    // оплачено из резерва: карту не трогает
      exp({ amount: 500 }),                                                                          // кофе: −
      exp({ amount: 777, created_at: '2026-12-23T10:00:00Z' }),                                      // до сверки
    ];
    expect(cardBalance(anchor, incomes, expenses)).toBe(10000 + 25474 - 8000 + 2000 + 68208 - 12000 - 3000 - 500);
  });
});

describe('баланс на карте: удаление и правка старого', () => {
  it('сняла галочку с давно оплаченного платежа — деньги вернулись; поправила сумму старой траты — баланс изменился', async () => {
    const { cardTotal } = await import('../src/lib/money');
    const kv = exp({ amount: 12000, kind: 'payment', created_at: '2026-12-20T10:00:00Z' });
    const coffee = exp({ amount: 500, created_at: '2026-12-20T11:00:00Z' });
    const incomes = [inc({ amount: 60000, created_at: '2026-12-13T10:00:00Z' })];
    const anchor = { amount: 30000, at: '2026-12-24T09:00:00Z', base: cardTotal(incomes, [kv, coffee]) };
    expect(cardBalance(anchor, incomes, [kv, coffee])).toBe(30000);
    expect(cardBalance(anchor, incomes, [coffee])).toBe(42000);                    // сняла галочку с квартплаты
    expect(cardBalance(anchor, incomes, [kv, { ...coffee, amount: 800 }])).toBe(29700); // кофе был 800
    expect(cardBalance(anchor, [], [kv, coffee])).toBe(-30000);                     // сняла отметку «аванс пришёл»
  });
});
