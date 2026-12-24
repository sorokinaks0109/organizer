import { describe, expect, it } from 'vitest';
import { principalOf, schedule } from '../src/lib/debts';

describe('долги', () => {
  it('без процентов: остаток делится на платёж', () => {
    const s = schedule({ balance: 25000, payment: 10000, rate: null }, '2026-11');
    expect(s.map((r) => r.ym)).toEqual(['2026-11', '2026-12', '2027-01']);
    expect(s[2]).toMatchObject({ payment: 5000, left: 0 });
  });
  it('с процентами: часть платежа — проценты, остаток уменьшается на остальное', () => {
    const s = schedule({ balance: 100000, payment: 10000, rate: 24 }, '2026-11');
    expect(s[0]).toMatchObject({ interest: 2000, principal: 8000, left: 92000 });
    expect(s[s.length - 1].left).toBe(0);
    expect(principalOf({ balance: 100000, rate: 24 }, 10000)).toBe(8000);
  });
  it('платёж меньше процентов — график пустой', () => {
    expect(schedule({ balance: 100000, payment: 1000, rate: 24 }, '2026-11')).toEqual([]);
  });
});

describe('долги: месяцы и свои суммы', () => {
  it('свой платёж в отдельный месяц меняет график', async () => {
    const { schedule, planYmOf } = await import('../src/lib/debts');
    const s = schedule({ balance: 30000, payment: 10000, rate: null, amounts: { '2027-01': 5000 } }, '2026-12');
    expect(s.map((r) => [r.ym, r.payment])).toEqual([['2026-12', 10000], ['2027-01', 5000], ['2027-02', 10000], ['2027-03', 5000]]);
    expect(planYmOf('2026-12', 'zp')).toBe('2026-11'); // зарплата 11 декабря — это расчёт за ноябрь
    expect(planYmOf('2026-12', 'avans')).toBe('2026-12');
  });
});

describe('долги: срок платежа и выплата до него', () => {
  it('срок 16-го: аванс — 28-го прошлого месяца, зарплата — 13-го этого', async () => {
    const { planYmOf, payYmOf, payoutOptions } = await import('../src/lib/debts');
    expect(planYmOf('2027-01', 'avans', 16)).toBe('2026-12');  // аванс 28 декабря
    expect(planYmOf('2027-01', 'zp', 16)).toBe('2026-12');     // зарплата 13 января (расчёт за декабрь)
    expect(payYmOf('2026-12', 'avans', 16)).toBe('2027-01');
    const o = payoutOptions('2027-01', 16, (d) => d);
    expect(o.map((x) => [x.key, x.date])).toEqual([['zp', '2027-01-13'], ['avans', '2026-12-28'], ['zp', '2026-12-13'], ['avans', '2026-11-28']]);
  });
  it('срок 5-го: зарплата 13-го позапрошлого периода, аванс 28-го прошлого месяца', async () => {
    const { planYmOf, payoutOptions } = await import('../src/lib/debts');
    expect(planYmOf('2027-01', 'zp', 5)).toBe('2026-11');      // зарплата 13 декабря
    expect(payoutOptions('2027-01', 5, (d) => d).map((x) => x.date).slice(0, 2)).toEqual(['2026-12-28', '2026-12-13']);
  });
  it('срок 30-го: аванс того же месяца', async () => {
    const { planYmOf } = await import('../src/lib/debts');
    expect(planYmOf('2027-01', 'avans', 30)).toBe('2027-01');
  });
});

describe('долги: любая выплата до срока', () => {
  it('lead — та же по счёту выплата до срока каждый месяц; обратный поиск месяца платежа', async () => {
    const { planPeriodOf, payYmOfDebt, leadOf } = await import('../src/lib/debts');
    const d = { key: 'zp' as const, dueDay: 16, lead: 2 }; // третья до срока: зарплата 13-го прошлого месяца
    expect(planPeriodOf(d, '2027-01')).toEqual({ ym: '2026-11', key: 'zp' }); // 13 декабря
    expect(planPeriodOf(d, '2027-02')).toEqual({ ym: '2026-12', key: 'zp' }); // 13 января
    expect(payYmOfDebt(d, { ym: '2026-11', key: 'zp' })).toBe('2027-01');
    expect(leadOf({ key: 'avans', dueDay: 16 }, '2027-01')).toBe(1); // старый «с аванса» = вторая до срока (28 дек)
  });
});
