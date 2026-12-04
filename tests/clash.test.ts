import { describe, expect, it } from 'vitest';
import { findClashes } from '../src/lib/clash';
import type { CalEvent } from '../src/lib/gcal';
import type { Item } from '../src/lib/types';

const ev = (id: string, day: string, time: string, endTime = '', title = id, allDay = false): CalEvent =>
  ({ id, calendarId: 'c', family: false, title, link: '', start: '', end: '', allDay, attendees: [], fromOrganizer: false, recurring: false, day, time, endTime });
const events = [
  ev('ballet', '2026-12-07', '19:00', '20:30', 'Балет №3'),
  ev('doc', '2026-12-07', '10:00', '', 'Стоматолог'),
  ev('trip', '2026-12-08', '', '', 'Командировка', true),
  ev('off', '2026-12-07', '19:30', '20:00', 'Балет отменили'),
];
const tasks = [{ id: 't1', kind: 'task', done: false, due_date: '2026-12-07', due_time: '19:15', title: 'Позвонить маме' } as Item];

describe('findClashes', () => {
  it('со временем — пересечения, отменённое не считается', () => {
    expect(findClashes({ date: '2026-12-07', start: '20:00', end: '21:00' }, events, tasks).map((c) => c.title)).toEqual(['Балет №3']);
    expect(findClashes({ date: '2026-12-07', start: '19:00' }, events, tasks).map((c) => c.title)).toEqual(['Балет №3', 'Позвонить маме']);
    expect(findClashes({ date: '2026-12-07', start: '10:30' }, events, tasks).map((c) => c.title)).toEqual(['Стоматолог']);
    expect(findClashes({ date: '2026-12-07', start: '13:00' }, events, tasks)).toEqual([]);
  });
  it('событие на весь день мешает любому времени', () => {
    expect(findClashes({ date: '2026-12-08', start: '15:00' }, events, tasks).map((c) => c.title)).toEqual(['Командировка']);
  });
  it('без времени — всё за эти дни', () => {
    expect(findClashes({ date: '2026-12-07', end_date: '2026-12-08' }, events, tasks).map((c) => c.title).sort()).toEqual(['Балет №3', 'Командировка', 'Позвонить маме', 'Стоматолог']);
  });
});
