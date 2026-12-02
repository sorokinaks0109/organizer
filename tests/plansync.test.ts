import { describe, expect, it } from 'vitest';
import { syncMonth } from '../src/lib/planSync';
import type { MoneyMonth } from '../src/lib/types';

const m = (ym: string, avans: MoneyMonth['plan']['avans'], zp: MoneyMonth['plan']['zp'] = []): MoneyMonth => ({ ym, income: {}, got: {}, plan: { avans, zp } });

describe('syncMonth', () => {
  it('переносит разбивку, суммы и перенос на зарплату, не трогая разовые и оплаченные', () => {
    const tpl = m('2026-11', [{ id: 'sgk', name: 'СГК', sum: 11200, cat: 'ЖКХ', paid: true }], [
      { id: 'svet', name: 'Свет ТВ', sum: 900, cat: 'ЖКХ', paid: false },
      { id: 'kap', name: 'Капремонт ТВ', sum: 1500, cat: 'ЖКХ', paid: false },
      { id: 'once', name: 'Разовый', sum: 100, cat: 'Разное', paid: false, once: true },
    ]);
    const later = m('2027-01', [
      { id: 'sgk', name: 'СГК', sum: 6000, cat: 'ЖКХ', paid: false },
      { id: 'old', name: 'Свет капремонт ТВ', sum: 2000, cat: 'ЖКХ', paid: false },
      { id: 'ins', name: 'Страхование', sum: 14500, cat: 'Страховка', paid: false, once: true },
      { id: 'debt', name: 'Кредит', sum: 5000, cat: 'Кредиты', paid: false, debt: 'd1' },
    ]);
    const { month, diff } = syncMonth(tpl, later);
    expect(month.plan.avans!.map((r) => [r.name, r.sum])).toEqual([['СГК', 11200], ['Страхование', 14500], ['Кредит', 5000]]);
    expect(month.plan.avans![0].paid).toBe(false);
    expect(month.plan.zp!.map((r) => r.name)).toEqual(['Свет ТВ', 'Капремонт ТВ']);
    expect(diff).toEqual({ added: [{ id: 'svet', text: 'Свет ТВ' }, { id: 'kap', text: 'Капремонт ТВ' }], removed: [{ id: 'old', text: 'Свет капремонт ТВ' }], changed: [{ id: 'sgk', text: 'СГК' }] });
  });
  it('отмеченное «не менять» остаётся как было', () => {
    const tpl = m('2026-11', [{ id: 'sgk', name: 'СГК', sum: 11200, cat: 'ЖКХ', paid: false }]);
    const later = m('2027-01', [{ id: 'sgk', name: 'СГК', sum: 6000, cat: 'ЖКХ', paid: false }]);
    expect(syncMonth(tpl, later, new Set(['sgk'])).month.plan.avans![0].sum).toBe(6000);
  });
  it('оплаченное в будущем месяце остаётся как есть', () => {
    const tpl = m('2026-11', [{ id: 'a', name: 'А', sum: 2, cat: 'x', paid: false }]);
    const later = m('2026-12', [{ id: 'a', name: 'А', sum: 1, cat: 'x', paid: true, paid_sum: 1 }]);
    expect(syncMonth(tpl, later).month.plan.avans![0]).toMatchObject({ sum: 1, paid: true });
  });
});
