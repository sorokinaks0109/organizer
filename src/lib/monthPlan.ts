// «Новогодний декабрь»: план на каждый день (строки «08:00 Учёба»), галочки, звёздочки адвент-календаря и подарок.
// Хранится в настройках (settings.monthPlan). Пункты показываются прямо в ленте дня, отдельной карточки нет.
import { iso, parseIso } from './dates';

export type MonthPlan = {
  ym: string;                          // месяц плана, например 2026-12
  days: Record<string, string[]>;      // пункты на день: «08:00 Учёба: Метод» или просто «15 минут чтения»
  done: Record<string, string[]>;      // какие пункты дня отмечены
  goal: number;                        // сколько звёздочек нужно для подарка
  gift: string;
};

export type PlanItem = { text: string; time: string | null; title: string; done: boolean };

export function splitItem(s: string): { time: string | null; title: string } {
  const m = s.trim().match(/^(\d{1,2})[:.](\d{2})\s+(.+)$/);
  return m ? { time: `${m[1].padStart(2, '0')}:${m[2]}`, title: m[3] } : { time: null, title: s.trim() };
}

export function itemsOn(p: MonthPlan | undefined, day: string): PlanItem[] {
  if (!p || day.slice(0, 7) !== p.ym) return [];
  const done = new Set(p.done[day] || []);
  return (p.days[day] || []).filter((s) => s.trim()).map((text) => ({ text, ...splitItem(text), done: done.has(text) }));
}

/** День засчитан (звёздочка), если отмечено не меньше трёх четвертей пунктов: 3 из 4, 4 из 5. */
export function starOn(p: MonthPlan | undefined, day: string) {
  const it = itemsOn(p, day);
  return it.length > 0 && it.filter((x) => x.done).length >= Math.ceil(it.length * 0.75);
}

export const starsCount = (p: MonthPlan | undefined) => (p ? Object.keys(p.days).filter((d) => starOn(p, d)).length : 0);

/** План декабря 2026 по договорённости: утро 8–10 учёба, пятница — настолка, воскресенье — прогулка,
 *  каждый вечер — телефон в 22:00, чтение, сон в 23:00. Балет не пишем — он уже в календаре. */
export function defaultDecember(ym = '2026-12'): MonthPlan {
  const days: Record<string, string[]> = {};
  const evening = ['22:00 Телефон — в режим сна', '22:00 15 минут чтения', '23:00 Сон'];
  for (let d = parseIso(`${ym}-01`); iso(d).slice(0, 7) === ym; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    const day = iso(d), n = d.getDate(), wd = d.getDay();
    const list: string[] = [];
    if (n >= 7 && n <= 10) list.push('Командировка в Питер');
    else if (n === 31) list.push('Встретить Новый год 🎄');
    else {
      if (wd >= 1 && wd <= 5) list.push(n < 15 || wd === 2 || wd === 4 ? '08:00 Учёба: аспирантура' : '08:00 Учёба: Метод');
      if (wd === 5) list.push('19:00 Настолка с семьёй');
      if (wd === 0) list.push('16:00 Прогулка с семьёй');
    }
    days[day] = n === 31 ? list : [...list, ...evening];
  }
  return { ym, days, done: {}, goal: 22, gift: 'Кофемашина' };
}
