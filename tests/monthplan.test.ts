import { describe, expect, it } from 'vitest';
import { defaultDecember, itemsOn, splitItem, starOn, starsCount } from '../src/lib/monthPlan';

describe('новогодний декабрь', () => {
  const p = defaultDecember();
  it('план по умолчанию', () => {
    expect(itemsOn(p, '2026-12-01').map((x) => x.text)).toEqual(['08:00 Учёба: аспирантура', '22:00 Телефон — в режим сна', '22:00 15 минут чтения', '23:00 Сон']);
    expect(itemsOn(p, '2026-12-16')[0].text).toBe('08:00 Учёба: Метод');   // среда после 15-го
    expect(itemsOn(p, '2026-12-17')[0].text).toBe('08:00 Учёба: аспирантура'); // четверг
    expect(itemsOn(p, '2026-12-04').map((x) => x.title)).toContain('Настолка с семьёй');
    expect(itemsOn(p, '2026-12-06').map((x) => x.title)).toContain('Прогулка с семьёй');
    expect(itemsOn(p, '2026-12-08')[0].title).toBe('Командировка в Питер');
    expect(itemsOn(p, '2026-11-30')).toEqual([]);
  });
  it('звёздочка — от трёх четвертей пунктов', () => {
    const d = '2026-12-01', all = p.days[d];
    expect(starOn({ ...p, done: { [d]: all.slice(0, 2) } }, d)).toBe(false);
    expect(starOn({ ...p, done: { [d]: all.slice(0, 3) } }, d)).toBe(true);
    expect(starsCount({ ...p, done: { [d]: all } })).toBe(1);
  });
  it('время в начале строки', () => {
    expect(splitItem('8.30 Йога')).toEqual({ time: '08:30', title: 'Йога' });
    expect(splitItem('Позвонить маме')).toEqual({ time: null, title: 'Позвонить маме' });
  });
});
