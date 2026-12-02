// Подтянуть будущие месяцы плана к образцу (обычно — текущему месяцу): постоянные платежи берутся из образца
// (названия, суммы, категория, аванс или зарплата). Разовые, долги и уже оплаченные строки будущего месяца не трогаются.
import type { MoneyMonth, PlanRow } from './types';
import type { PayKey } from './money';

const KEYS: PayKey[] = ['avans', 'zp'];
const recurring = (r: PlanRow) => !r.once && !r.debt;
const copy = (r: PlanRow): PlanRow => ({ id: r.id, name: r.name, sum: r.sum, cat: r.cat, paid: false, ...(r.note ? { note: r.note } : {}) });

export type Change = { id: string; text: string };
export type SyncDiff = { added: Change[]; removed: Change[]; changed: Change[] };

/** skip — id строк, которые оставить в будущем месяце как есть. */
export function syncMonth(template: MoneyMonth, later: MoneyMonth, skip: Set<string> = new Set()): { month: MoneyMonth; diff: SyncDiff } {
  const diff: SyncDiff = { added: [], removed: [], changed: [] };
  const old = new Map<string, { r: PlanRow; k: PayKey }>();
  for (const k of KEYS) for (const r of later.plan[k] || []) old.set(r.id, { r, k });
  const tplIds = new Set(KEYS.flatMap((k) => (template.plan[k] || []).filter(recurring).map((r) => r.id)));
  const plan: MoneyMonth['plan'] = { avans: [], zp: [] };
  for (const k of KEYS) {
    // Сначала — постоянные из образца, в его порядке.
    for (const t of (template.plan[k] || []).filter(recurring)) {
      const was = old.get(t.id);
      if (was?.r.paid) { plan[was.k]!.push(was.r); continue; } // оплаченное не меняем
      const differs = !was || was.r.name !== t.name || was.r.sum !== t.sum || was.k !== k || was.r.cat !== t.cat;
      if (!differs) { plan[k]!.push(was!.r); continue; }
      if (!was) diff.added.push({ id: t.id, text: t.name });
      else diff.changed.push({ id: t.id, text: was.r.name === t.name ? t.name : `${was.r.name} → ${t.name}` });
      if (skip.has(t.id)) { if (was) plan[was.k]!.push(was.r); continue; }
      plan[k]!.push(copy(t));
    }
    // Остальное своё у будущего месяца: разовые, долги, оплаченные.
    for (const r of later.plan[k] || []) {
      if (tplIds.has(r.id)) continue;
      if (!recurring(r) || r.paid) { plan[k]!.push(r); continue; }
      diff.removed.push({ id: r.id, text: r.name });
      if (skip.has(r.id)) plan[k]!.push(r);
    }
  }
  return { month: { ...later, plan }, diff };
}

/** Сводка изменений по всем будущим месяцам: строка → в скольких месяцах. */
export function syncPreview(template: MoneyMonth, later: MoneyMonth[]) {
  const all = new Map<string, { id: string; text: string; kind: 'added' | 'removed' | 'changed'; months: number }>();
  for (const m of later) {
    const { diff } = syncMonth(template, m);
    for (const kind of ['added', 'removed', 'changed'] as const) for (const c of diff[kind]) {
      const key = kind + c.id + c.text;
      const x = all.get(key); if (x) x.months++; else all.set(key, { ...c, kind, months: 1 });
    }
  }
  return [...all.values()];
}
