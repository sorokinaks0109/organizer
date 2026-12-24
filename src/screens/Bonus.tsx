// Премия в «Плане»: сколько ждём, пришла ли, и распределение — платежи, погашение долга, в резерв, на жизнь.
import { useState } from 'react';
import { useStore } from '../lib/store';
import { absDate, MON_N, MON_SHORT, money, parseIso, todayIso } from '../lib/dates';
import { bounds, nextPeriod, PAY, periodOf, prevPeriod, type Period } from '../lib/money';
import { DEFAULT_PAYROLL, payDay } from '../lib/payroll';
import { bonusHint, bonusSummary, expectedIncomes, isVacation, moveBonusRow, confirmBonus, deleteBonus, deleteBonusRow, payBonusRow, saveBonus, saveBonusRow, TO_LIVE, TO_RESERVE, unconfirmBonus, unpayBonusRow, type Bonus } from '../lib/bonus';
import type { PlanRow } from '../lib/types';
import { CHECK, Sheet, useToast } from '../components/ui';
import { usePlanCats } from './Money';
import { payoutHint } from '../lib/moneyActions';

const short = (d: string) => { const x = parseIso(d); return `${x.getDate()} ${MON_SHORT[x.getMonth()]}`; };
const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
const kindOf = (r: PlanRow) => (r.debt && r.payoff === false ? 'платёж по кредиту' : r.debt ? 'погасить долг' : r.cat === TO_RESERVE ? 'в резерв' : r.cat === TO_LIVE ? 'на жизнь — к текущим деньгам' : r.cat);

export function BonusCard({ b }: { b: Bonus }) {
  const store = useStore();
  const toast = useToast();
  const [edit, setEdit] = useState(false);
  const [row, setRow] = useState<PlanRow | 'new' | null>(null);
  const [open, setOpen] = useState(true);
  const s = bonusSummary(b);
  const tick = async (r: PlanRow) => {
    if (r.paid) { await unpayBonusRow(store, b, r); return; }
    await payBonusRow(store, b, r);
    toast(r.debt && r.payoff === false ? `${r.name}: оплачено, остаток кредита уменьшился` : r.debt ? `${r.name}: долг закрыт, будущие платежи убраны` : r.cat === TO_RESERVE ? `${money(r.sum)} — в резерве` : r.cat === TO_LIVE ? `${money(r.sum)} — в текущих деньгах` : `${r.name}: оплачено`);
  };
  return (
    <div className="block bonus">
      <div className="bh">
        <h4>{isVacation(b) ? '🏖' : '🎁'} {b.name} {short(b.date)}</h4>
        <button type="button" onClick={() => setEdit(true)} style={{ textDecoration: 'none', color: b.got ? 'var(--ok)' : 'var(--ink)', fontWeight: 600 }}>{b.got ? '' : '≈'}+{money(b.amount)}</button>
      </div>
      {!b.got && b.date <= todayIso() && <button className="pill" type="button" onClick={() => setEdit(true)}>Пришло? Подтвердить сумму</button>}
      <button type="button" className="paidtoggle" style={{ marginTop: 0 }} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>Распределение{b.rows.length ? ` · сделано ${b.rows.filter((r) => r.paid).length} из ${b.rows.length}` : ''}</span>
        <b>{money(s.planned)} {open ? '▴' : '▾'}</b>
      </button>
      {open && <>
        {b.rows.map((r) => (
          <div key={r.id} className={'payrow' + (r.paid ? ' on' : '') + (r.cat === TO_RESERVE || r.cat === TO_LIVE ? ' res' : '')}>
            <button type="button" className="cb" aria-label={(r.paid ? 'Снять отметку: ' : 'Сделано: ') + r.name} onClick={() => tick(r)}>{r.paid ? CHECK : null}</button>
            <button type="button" className="nm" onClick={() => setRow(r)}>{r.name}{r.note && <small style={{ fontStyle: 'italic' }}>{r.note}</small>}<small>{kindOf(r)}{r.paid && r.paid_on ? ` · ${short(r.paid_on)}` : ''}</small></button>
            <span className="sm">{money(r.paid ? r.paid_sum ?? r.sum : r.sum)}</span>
          </div>
        ))}
        <button className="btn ghost" type="button" style={{ alignSelf: 'flex-start', paddingInline: 0 }} onClick={() => setRow('new')}>+ куда направить</button>
      </>}
      <div className="kv" style={{ paddingTop: 6 }}>
        <span>{s.free < 0 ? 'Не хватает' : 'Не распределено'}</span>
        <b style={{ color: s.free < 0 ? 'var(--danger)' : s.free > 0 ? 'var(--ink)' : 'var(--ok)' }}>{money(Math.abs(s.free))}</b>
      </div>
      {edit && <BonusSheet b={b} onClose={() => setEdit(false)} />}
      {row && <BonusRowSheet key={row === 'new' ? 'new' : row.id} b={b} row={row === 'new' ? null : row} onClose={() => setRow(null)} />}
    </div>
  );
}

/** Новая премия или правка: название, дата, сумма; «Пришла» — в доходы. */
export function BonusSheet({ b, onClose }: { b: Bonus | null; onClose: () => void }) {
  const store = useStore();
  const toast = useToast();
  const [name, setName] = useState(b?.name || 'Премия');
  const [date, setDate] = useState(b?.date || todayIso());
  const [sum, setSum] = useState(b ? String(b.amount) : '');
  const [busy, setBusy] = useState(false);
  const ok = !!name.trim() && !!date && num(sum) > 0;
  const next = (): Bonus => ({ ...(b || { id: crypto.randomUUID(), rows: [] }), name: name.trim(), date, amount: num(sum) });
  const run = async (f: () => Promise<void>, msg: string) => { setBusy(true); await f(); setBusy(false); toast(msg); onClose(); };
  return (
    <Sheet open onClose={onClose}>
      <h3>{b ? b.name : 'Новое поступление'}</h3>
      <span className="mini">{b && isVacation(b) ? 'Отпускные из графика отпусков: сумма посчитана по среднему дневному. Даты отпуска меняются в «Зарплата и отпуска». ' : 'Премия, заказ, возврат налога — всё, что придёт сверх аванса и зарплаты. '}Своя карточка в «Плане»: сколько придёт и куда направить. Когда отметишь «Пришло» — сумма прибавится к балансу на карте, а строки «куда направить» встанут в «отложено» до отметки.</span>
      <label className="lbl" style={{ flex: 'none' }}>Название<input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Премия за год, аванс" /></label>
      <div className="row">
        <label className="lbl">Когда<input className="field" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="lbl">Сумма на руки, ₽<input className="field" inputMode="decimal" value={sum} onChange={(e) => setSum(e.target.value)} /></label>
      </div>
      <div className="row">
        <button className="btn primary" type="button" disabled={!ok || busy} onClick={() => run(() => saveBonus(store, next()), 'Сохранено')}>Сохранить</button>
        {b && !b.got && <button className="btn" type="button" disabled={!ok || busy} onClick={() => run(() => confirmBonus(store, next(), num(sum)), `${name}: ${money(num(sum))} — в доходах`)}>Пришло</button>}
        {b?.got && <button className="btn ghost" type="button" disabled={busy} onClick={() => run(() => unconfirmBonus(store, b), 'Отметка снята')}>Не пришло</button>}
        {b && !isVacation(b) && <button className="btn ghost danger" type="button" disabled={busy} onClick={() => run(() => deleteBonus(store, b), 'Удалено')}>Удалить</button>}
      </div>
    </Sheet>
  );
}

const KINDS = [{ v: 'pay', t: 'Платёж или покупка' }, { v: 'debt', t: 'Погасить долг полностью' }, { v: 'reserve', t: 'Отложить в резерв' }, { v: 'live', t: 'На жизнь (остаётся на карте)' }] as const;

function BonusRowSheet({ b, row, onClose }: { b: Bonus; row: PlanRow | null; onClose: () => void }) {
  const store = useStore();
  const cats = usePlanCats();
  const debts = (store.settings.debts || []).filter((d) => !d.closed || d.id === row?.debt);
  const [kind, setKind] = useState<'pay' | 'debt' | 'reserve' | 'live'>(row?.debt ? 'debt' : row?.cat === TO_RESERVE ? 'reserve' : row?.cat === TO_LIVE ? 'live' : 'pay');
  const [name, setName] = useState(row?.name || '');
  const [sum, setSum] = useState(row ? String(row.paid ? row.paid_sum ?? row.sum : row.sum) : '');
  const [cat, setCat] = useState(row && !row.debt && row.cat !== TO_RESERVE && row.cat !== TO_LIVE ? row.cat : cats[0]);
  const [debt, setDebt] = useState(row?.debt || debts[0]?.id || '');
  const [memo, setMemo] = useState(row?.note || '');
  const [busy, setBusy] = useState(false);
  // «Из чего платить»: эта премия, другие премии и отпускные, ближайшие аванс и зарплата — только для платежа или покупки.
  const pr = store.settings.payroll ?? DEFAULT_PAYROLL;
  const sources: { value: string; date: string; label: string; to?: { period: Period } | { bonus: Bonus } | { back: true } }[] = [{ value: 'cur', date: b.date, label: `✓ ${isVacation(b) ? '🏖' : '🎁'} ${b.name} · ${absDate(b.date)} — ${bonusHint(b)}` }];
  const debtPay = !!row?.debt && row.payoff === false;
  if (row && !row.paid && debtPay) {
    sources.push({ value: 'back', date: '', label: 'Вернуть в выплату по графику кредита', to: { back: true } });
    for (const x of expectedIncomes(store)) if (x.id !== b.id) sources.push({ value: 'b' + x.id, date: x.date, label: `${isVacation(x) ? '🏖' : '🎁'} ${x.name} · ${absDate(x.date)} — ${bonusHint(x)}`, to: { bonus: x } });
  } else if (row && !row.paid && kind === 'pay') {
    let q = prevPeriod(periodOf(todayIso() > b.date ? todayIso() : b.date));
    for (let i = 0; i < 8; i++) { const per = q, d = payDay(bounds(per).start, pr); sources.push({ value: `p${per.ym}${per.key}`, date: d, label: `${PAY[per.key].name} · ${absDate(d)} — ${payoutHint(store, per)}`, to: { period: per } }); q = nextPeriod(q); }
    for (const x of expectedIncomes(store)) if (x.id !== b.id) sources.push({ value: 'b' + x.id, date: x.date, label: `${isVacation(x) ? '🏖' : '🎁'} ${x.name} · ${absDate(x.date)} — ${bonusHint(x)}`, to: { bonus: x } });
    sources.sort((a, c) => a.date.localeCompare(c.date));
  }
  const moveTo = async (v: string) => {
    const s = sources.find((x) => x.value === v);
    if (!s?.to || !row) return;
    setBusy(true); await moveBonusRow(store, b, row, s.to); onClose();
  };
  const pickDebt = (id: string) => { setDebt(id); const d = debts.find((x) => x.id === id); if (d) { setName(`${d.name} — погасить`); setSum(String(d.balance)); } };
  const ok = !!name.trim() && num(sum) > 0 && (kind !== 'debt' || !!debt);
  const save = async () => {
    setBusy(true);
    const base: PlanRow = row || { id: crypto.randomUUID(), name: '', sum: 0, cat: '', paid: false };
    const next: PlanRow = { ...base, name: name.trim(), sum: row?.paid ? base.sum : num(sum), cat: kind === 'reserve' ? TO_RESERVE : kind === 'live' ? TO_LIVE : kind === 'debt' ? 'Кредиты' : cat, once: true };
    if (kind === 'debt') next.debt = debt; else delete next.debt;
    if (memo.trim()) next.note = memo.trim(); else delete next.note;
    await saveBonusRow(store, b, next);
    setBusy(false); onClose();
  };
  return (
    <Sheet open onClose={onClose}>
      <h3>{row ? row.name : `${b.name}: куда направить`}</h3>
      {row?.debt && row.payoff === false ? <span className="mini">Платёж по кредиту за {row.pay_ym ? MON_N[Number(row.pay_ym.slice(5, 7)) - 1].toLowerCase() : 'месяц'} — платится из этой карточки. Галочка запишет расход и уменьшит остаток кредита.</span> : <div className="chips">{KINDS.map((k) => <button key={k.v} type="button" className="chip" aria-pressed={kind === k.v} disabled={!!row?.paid} onClick={() => { setKind(k.v); if (k.v === 'debt' && debt) pickDebt(debt); if (k.v === 'reserve' && !name) setName('В резерв'); if (k.v === 'live' && !name) setName('На жизнь'); }}>{k.t}</button>)}</div>}
      {kind === 'debt' && row?.payoff !== false && (debts.length
        ? <label className="lbl" style={{ flex: 'none' }}>Какой долг<select className="field" value={debt} disabled={!!row?.paid} onChange={(e) => pickDebt(e.target.value)}>{debts.map((d) => <option key={d.id} value={d.id}>{d.name} · {money(d.balance)}</option>)}</select></label>
        : <span className="msg">Открытых долгов нет — добавь в «Долгах».</span>)}
      <div className="row">
        <label className="lbl" style={{ flex: '2 1 160px' }}>Название<input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Подарки на НГ" /></label>
        <label className="lbl">Сумма, ₽<input className="field" inputMode="decimal" value={sum} disabled={!!row?.paid} onChange={(e) => setSum(e.target.value)} /></label>
      </div>
      {kind === 'pay' && <label className="lbl" style={{ flex: 'none' }}>Категория<select className="field" value={cat} onChange={(e) => setCat(e.target.value)}>{cats.map((c) => <option key={c}>{c}</option>)}</select></label>}
      <label className="lbl" style={{ flex: 'none' }}>Примечание<input className="field" value={memo} placeholder="Например: вклад ГПБ на 4 мес. под СОГАЗ" onChange={(e) => setMemo(e.target.value)} /></label>
      {sources.length > 1 && <>
        <label className="lbl" style={{ flex: 'none' }}>Из чего платить
          <select className="field" value="cur" disabled={busy} onChange={(e) => moveTo(e.target.value)}>{sources.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select>
        </label>
        <span className="mini">Выберешь аванс или зарплату — покупка уйдёт туда разовым платежом; другую премию или отпускные — в их карточку.</span>
      </>}
      {row?.paid && <span className="mini">Уже отмечено. Чтобы поменять сумму или вид — сними галочку в карточке.</span>}
      {row?.payoff !== false && <span className="mini">{kind === 'debt' ? 'Сумму досрочного погашения смотри в приложении банка. Галочка закроет долг: будущие платежи по нему исчезнут, в расходах появится эта сумма.'
        : kind === 'reserve' ? 'Галочка переведёт сумму в копилку «Резерв». Взять обратно — «Резерв» → «Взять на жизнь».'
        : kind === 'live' ? 'Эти деньги остаются на карте на жизнь — галочка просто отмечает, что так решила. Подарки и покупки с них записывай обычными тратами.'
        : 'Галочка запишет расход на эту сумму.'}</span>}
      <div className="row">
        <button className="btn primary" type="button" disabled={!ok || busy} onClick={save}>Сохранить</button>
        {row && <button className="btn ghost danger" type="button" disabled={busy} onClick={async () => { setBusy(true); await deleteBonusRow(store, b, row); onClose(); }}>Удалить</button>}
      </div>
    </Sheet>
  );
}
