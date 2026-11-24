import { describe, expect, it } from 'vitest';
import { parseBulk, parseMonth } from '../src/lib/bulk';

describe('платежи списком', () => {
  it('месяцы в разных записях', () => {
    expect(parseMonth('12.2026')).toBe('2026-12');
    expect(parseMonth('декабрь 2026')).toBe('2026-12');
    expect(parseMonth('2027-01')).toBe('2027-01');
    expect(parseMonth('13.2026')).toBeNull();
  });
  it('строка с примечанием и без; с зарплаты — в план прошлого месяца', () => {
    const { rows, errors } = parseBulk('12.2026; Страховка Глория; 3 000; закрыть взнос 25.12.2026\n01.2027; Страховка Виталити; 3357\nчепуха', 'zp');
    expect(rows[0]).toEqual({ payYm: '2026-12', planYm: '2026-11', name: 'Страховка Глория', sum: 3000, note: 'закрыть взнос 25.12.2026' });
    expect(rows[1]).toMatchObject({ planYm: '2026-12', note: null });
    expect(errors).toHaveLength(1);
  });
});
