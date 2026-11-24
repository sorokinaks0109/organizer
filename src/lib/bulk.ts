// Платежи списком: «12.2026; Страховка Глория; 3000; закрыть взнос 25.12.2026» — каждая строка становится
// разовым платежом в нужном месяце. Месяц — когда деньги уходят; с зарплаты это расчёт за прошлый месяц.
import type { PayKey } from './money';
import { planYmOf } from './debts';

export type BulkRow = { payYm: string; planYm: string; name: string; sum: number; note: string | null };
export type BulkParse = { rows: BulkRow[]; errors: string[] };

const MONTHS: Record<string, number> = { янв: 1, фев: 2, мар: 3, апр: 4, май: 5, мая: 5, июн: 6, июл: 7, авг: 8, сен: 9, окт: 10, ноя: 11, дек: 12 };

/** «12.2026», «12/2026», «2026-12», «декабрь 2026» → «2026-12». */
export function parseMonth(s: string): string | null {
  const t = s.trim().toLowerCase();
  let m = t.match(/^(\d{1,2})[./](\d{4})$/);
  if (m && +m[1] >= 1 && +m[1] <= 12) return `${m[2]}-${m[1].padStart(2, '0')}`;
  m = t.match(/^(\d{4})-(\d{1,2})$/);
  if (m && +m[2] >= 1 && +m[2] <= 12) return `${m[1]}-${m[2].padStart(2, '0')}`;
  m = t.match(/^([а-яё]+)\s+(\d{4})$/);
  const mon = m && MONTHS[m[1].slice(0, 3)];
  return m && mon ? `${m[2]}-${String(mon).padStart(2, '0')}` : null;
}

export function parseBulk(text: string, key: PayKey): BulkParse {
  const rows: BulkRow[] = [], errors: string[] = [];
  text.split('\n').forEach((line, i) => {
    if (!line.trim()) return;
    const parts = line.split(/[;\t]/).map((x) => x.trim());
    const payYm = parseMonth(parts[0] || '');
    const name = parts[1] || '';
    const sum = Number((parts[2] || '').replace(/\s/g, '').replace(',', '.').replace(/₽|р\.?$/i, ''));
    if (!payYm || !name || !(sum > 0)) { errors.push(`Строка ${i + 1}: «${line.trim()}» — нужно «месяц; название; сумма; примечание»`); return; }
    rows.push({ payYm, planYm: planYmOf(payYm, key), name, sum, note: parts.slice(3).join('; ').trim() || null });
  });
  return { rows, errors };
}
