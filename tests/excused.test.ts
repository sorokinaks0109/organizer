import { describe, expect, it } from 'vitest';
import { isCancelled, isExcusedSkip } from '../src/lib/gcal';
import { attendanceText } from '../src/lib/train';
import type { CalEvent } from '../src/lib/gcal';

const ev = (title: string, day: string): CalEvent => ({ id: day, calendarId: 'c', family: false, title, link: '', start: '', end: '', allDay: false, attendees: [], fromOrganizer: false, recurring: false, day, time: '19:00', endTime: '' });

describe('пропуск по уважительной не в счёт', () => {
  it('такое занятие не считается и не путается с отменой', () => {
    const t = 'Балет: тренировка — пропуск по уважительной, не в счёт';
    expect(isCancelled(t)).toBe(true);
    expect(isExcusedSkip(t)).toBe(true);
    expect(isExcusedSkip('Балет: тренировка отменена')).toBe(false);
    expect(isCancelled('Балет: тренировка №3 из 12')).toBe(false);
  });
  it('в отчёте — как пропуск по уважительной', () => {
    const txt = attendanceText([ev('Балет: тренировка — пропуск по уважительной, не в счёт', '2026-12-07')], () => null, []);
    expect(txt).toContain('пропуск по уважительной причине (не в счёт абонемента)');
    expect(txt).toContain('по уважительной 1');
  });
});
