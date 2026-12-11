import { describe, expect, it } from 'vitest';
import { mergeVacations, parseVacationSchedule, payrollChanges, vacationPaysFor } from '../src/lib/vacationSchedule';
import { DEFAULT_PAYROLL } from '../src/lib/payroll';

// Так PDF графика отпусков читается в приложении (ФИО и табельный убраны).
const PDF = `Номер документа Дата составления На год
ПРОЕКТ ГРАФИКА ОТПУСКОВ 10.12.2026 2027
1 2 3 4 5 6 7 8
3 24.02 - 26.02
14 05.04 - 18.04
Филиал «Дивизион 4 04.05 - 07.05
Главный специалист 40710711
«Восточная Сибирь»// 1 11.06 - 11.06
2 01.09 - 02.09
12 11.10 - 22.10`;

// А так — pdftotext / OCR: «На год» и 2027 на разных строках.
const OCR = `Номер документа Дата составления На год
ПРОЕКТ ГРАФИКА ОТПУСКОВ 10.12.2026
2027
3 24.02-26.02
14 О5.04 — 18.04`;

describe('график отпусков', () => {
  it('PDF: год из шапки, шесть частей', () => {
    const r = parseVacationSchedule(PDF, '2026-12-11');
    expect(r.year).toBe(2027);
    expect(r.vacations).toEqual([
      { start: '2027-02-24', end: '2027-02-26' }, { start: '2027-04-05', end: '2027-04-18' }, { start: '2027-05-04', end: '2027-05-07' },
      { start: '2027-06-11', end: '2027-06-11' }, { start: '2027-09-01', end: '2027-09-02' }, { start: '2027-10-11', end: '2027-10-22' },
    ]);
  });
  it('OCR: год на другой строке, буква О вместо нуля', () => {
    const r = parseVacationSchedule(OCR, '2026-12-11');
    expect(r.year).toBe(2027);
    expect(r.vacations).toEqual([{ start: '2027-02-24', end: '2027-02-26' }, { start: '2027-04-05', end: '2027-04-18' }]);
  });
  it('без года — следующий год, если сейчас конец года; переход через Новый год', () => {
    const r = parseVacationSchedule('28.12 - 10.01', '2026-11-01');
    expect(r.vacations).toEqual([{ start: '2027-12-28', end: '2028-01-10' }]);
  });
  it('новые отпуска года заменяют старые этого года', () => {
    const old = [{ start: '2026-08-10', end: '2026-08-23' }, { start: '2027-07-01', end: '2027-07-14' }];
    expect(mergeVacations(old, 2027, [{ start: '2027-04-05', end: '2027-04-18' }])).toEqual([{ start: '2026-08-10', end: '2026-08-23' }, { start: '2027-04-05', end: '2027-04-18' }]);
  });
  it('пересчёт: отпуск в апреле уменьшает аванс и зарплату апреля, отпускные в четверг перед', () => {
    const p = { ...DEFAULT_PAYROLL, oklad: 98000, avgDaily: 3000 };
    const v = parseVacationSchedule(PDF, '2026-12-11').vacations;
    const ch = payrollChanges(p, [], v);
    const apr = ch.find((c) => c.ym === '2027-04')!;
    expect(apr.avans[1]).toBeLessThan(apr.avans[0]);
    expect(apr.zp[1]).toBeLessThan(apr.zp[0]);
    const pays = vacationPaysFor(p, v);
    expect(pays.find((x) => x.vacation.start === '2027-04-05')).toMatchObject({ date: '2027-04-01', days: 14 });
    expect(pays.find((x) => x.vacation.start === '2027-02-24')!.days).toBe(3);
  });
});
