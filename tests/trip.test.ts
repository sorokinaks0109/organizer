import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/supabase', () => ({
  callFn: async (_fn: string, body: Record<string, unknown>) => {
    if (body.action === 'create') return { id: 'ev', link: '', calendarId: 'primary' };
    return { items: [
      { type: 'event', title: 'Командировка в Санкт-Петербург', date: '2099-12-07', end_date: '2099-12-10', start: null, end: null },
      { type: 'event', title: '✈ Красноярск → Санкт-Петербург', date: '2099-12-07', start: '07:35', end_date: '2099-12-07', end: '08:55', tz: 'Asia/Krasnoyarsk', end_tz: 'Europe/Moscow' },
      { type: 'event', title: 'Плохая дата конца', date: '2099-12-07', end_date: '2099-12-01', tz: 'Марс/Олимп' },
    ] };
  },
}));

const { parseVoice } = await import('../src/lib/actions');

describe('поездки и рейсы', () => {
  it('событие на несколько дней и рейс с часовыми поясами', async () => {
    const store = { areas: [], projects: [], people: [], items: [], money_months: [], settings: {} };
    const out = await parseVoice('тест', store as never);
    expect(out[0]).toMatchObject({ type: 'event', date: '2099-12-07', end_date: '2099-12-10', start: null });
    expect(out[1]).toMatchObject({ start: '07:35', end: '08:55', tz: 'Asia/Krasnoyarsk', end_tz: 'Europe/Moscow', end_date: null });
    expect(out[2]).toMatchObject({ end_date: null, tz: null });
  });
});
