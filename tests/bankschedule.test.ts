import { describe, expect, it } from 'vitest';
import { parseBankSchedule, usualPayment } from '../src/lib/bankSchedule';

describe('график банка', () => {
  it('скрин Ozon: сумма перед датой и сетка «16 янв / 12 552 ₽»', () => {
    const ocr = `Ваши платежи\nБлижайший по графику\n9 560,77 ₽\n16 декабря спишем с Ozon Карты\nОстальные\n2027\n16 янв\n12 552 ₽\n16 фев\n12 226 ₽\n16 мар\n12 226 ₽\n16 апр\n12 613 ₽\n16 мая\n9 719 ₽\n16 июн\n3 403 ₽\nВнести платёж`;
    const r = parseBankSchedule(ocr, '2026-12-06');
    expect(r).toEqual([
      { ym: '2026-12', sum: 9560.77 }, { ym: '2027-01', sum: 12552 }, { ym: '2027-02', sum: 12226 },
      { ym: '2027-03', sum: 12226 }, { ym: '2027-04', sum: 12613 }, { ym: '2027-05', sum: 9719 }, { ym: '2027-06', sum: 3403 },
    ]);
    expect(usualPayment(r)).toBe(12226);
  });
  it('OCR читает строки сетки по рядам: даты, потом суммы', () => {
    const r = parseBankSchedule('16 янв 16 фев\n12 552 ₽ 12 226 ₽', '2026-12-06');
    expect(r).toEqual([{ ym: '2027-01', sum: 12552 }, { ym: '2027-02', sum: 12226 }]);
  });
  it('вставленный список', () => {
    expect(parseBankSchedule('16.12.2026 9560,77\n16.01.2027 12552', '2026-12-06')).toEqual([{ ym: '2026-12', sum: 9560.77 }, { ym: '2027-01', sum: 12552 }]);
  });
});
