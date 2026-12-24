// Долги и кредиты: остаток, платёж, график погашения; платёж можно вписать в предстоящие платежи.
import { useState } from 'react';
import { useStore } from '../lib/store';
import { useApp } from '../lib/context';
import { absDate, MON, money, todayIso, ymShift, ymTitle } from '../lib/dates';
import { bounds, PAY, type PayKey } from '../lib/money';
import { payDay, DEFAULT_PAYROLL } from '../lib/payroll';
import { applyBankSchedule, findPayoff, leadOf, planPeriodOf, payoutOptions, payOffDebt, undoPayoff, deleteDebt, saveDebt, schedule, scheduleStart, setDebtAmount, type Debt } from '../lib/debts';
import { parseBankSchedule, usualPayment } from '../lib/bankSchedule';
import { FileButton, useFileText } from '../components/FileText';
import { payoutHint } from '../lib/moneyActions';
import { Hero, Sheet, useToast } from '../components/ui';

const monthYear = (ym: string) => ymTitle(ym).toLowerCase();

export function Debts() {
  const store = useStore();
  const { go } = useApp();
  const debts = store.settings.debts || [];
  const open = debts.filter((d) => !d.closed), closed = debts.filter((d) => d.closed);
  const [edit, setEdit] = useState<Debt | 'new' | null>(null);
  const [show, setShow] = useState<string | null>(null);
  const [amt, setAmt] = useState<{ d: Debt; ym: string; sum: string } | null>(null);
  const [bank, setBank] = useState<Debt | null>(null);
  const [off, setOff] = useState<{ d: Debt; sum: string } | null>(null);
  const toast = useToast();
  const total = open.reduce((a, d) => a + d.balance, 0), monthly = open.reduce((a, d) => a + d.payment, 0);
  return (
    <>
      <Hero color="purple" title="Долги" onBack={() => go({ name: 'money' })}>
        <div className="big-num" style={{ color: 'var(--d-purple)' }}>{money(total)}</div>
        <span className="mini" style={{ color: 'var(--d-purple)' }}>осталось выплатить · {money(monthly)} в месяц</span>
      </Hero>
      {open.map((d) => {
        const start = scheduleStart(store, d), plan = schedule(d, start), last = plan[plan.length - 1];
        const stuck = d.payment > 0 && !plan.length && d.balance > 0;
        return (
          <div key={d.id} className="block">
            <div className="bh"><h4>{d.name}</h4><button type="button" onClick={() => setEdit(d)}>изменить</button></div>
            <div className="kv"><span>Остаток</span><b>{money(d.balance)}</b></div>
            <div className="kv"><span>Платёж</span><span style={{ textAlign: 'right' }}>{money(d.payment)} в месяц{d.rate ? `, ${d.rate}%` : ''}</span></div>
            <div className="kv"><span>Ближайший платёж</span><span style={{ textAlign: 'right' }}>{d.dueDay ? `до ${d.dueDay} ${MON[Number(start.slice(5, 7)) - 1]} · ` : ''}с выплаты «{PAY[planPeriodOf(d, start).key].name}» {absDate(payDay(bounds(planPeriodOf(d, start)).start, store.settings.payroll ?? DEFAULT_PAYROLL))}</span></div>
            <div className="kv"><span>Первый платёж</span><span>{monthYear(start)}</span></div>
            <div className="kv"><span>Последний платёж</span><span>{stuck ? 'платёж не покрывает проценты' : last ? `${monthYear(last.ym)} · всего ${plan.length}` : '—'}</span></div>
            <div className="row">
              <button type="button" className="btn" onClick={() => setBank(d)}>📷 Обновить по графику банка</button>
              <button type="button" className="btn" onClick={() => setOff({ d, sum: String(d.balance) })}>Погасить полностью</button>
            </div>
            <span className="mini">{d.inPlan ? 'Вписан в предстоящие платежи: оплатишь в «Деньгах» — остаток уменьшится сам.' : 'Не вписан в платежи.'} Остаток на {d.balanceAt.split('-').reverse().join('.')}.</span>
            {plan.length > 0 && <button type="button" className="paidtoggle" aria-expanded={show === d.id} onClick={() => setShow(show === d.id ? null : d.id)}><span>График платежей</span><b>{show === d.id ? '▴' : '▾'}</b></button>}
            {show === d.id && (
              <div className="cats">
                {plan.map((r) => (
                  <button key={r.ym} type="button" className="kv mini" style={{ border: 0, background: 'none', width: '100%', padding: '4px 0', textAlign: 'left' }} onClick={() => setAmt({ d, ym: r.ym, sum: String(r.payment) })}>
                    <span>{ymTitle(r.ym)}{d.amounts?.[r.ym] !== undefined ? ' ✎' : ''}</span>
                    <span><u>{money(r.payment)}</u>{r.interest ? ` (проценты ${money(r.interest)})` : ''} → остаток {money(r.left)}</span>
                  </button>
                ))}
                <span className="mini">Нажми на сумму месяца, чтобы поменять платёж только в этом месяце.</span>
              </div>
            )}
          </div>
        );
      })}
      {!open.length && <div className="empty">Долгов нет. Добавь кредит, рассрочку или долг — посчитаю, когда он закончится, и впишу платёж в план.</div>}
      <button type="button" className="addbtn" onClick={() => setEdit('new')}>＋ Долг или кредит</button>
      {closed.length > 0 && <div className="block"><div className="bh"><h4>Закрытые</h4></div>{closed.map((d) => {
        const po = findPayoff(store, d);
        return (
          <div key={d.id} className="sprow" style={{ alignItems: 'center' }}>
            <span className="ic">✓</span>
            <button type="button" style={{ background: 'none', border: 0, padding: 0, textAlign: 'left', color: 'inherit', font: 'inherit' }} onClick={() => setEdit(d)}>{d.name}<small>{po ? `погашен ${po.row.paid_on?.split('-').reverse().join('.')} · ${money(po.row.paid_sum ?? po.row.sum)}` : 'закрыт'}</small></button>
            <button type="button" className="btn ghost" style={{ marginLeft: 'auto', paddingInline: 0 }} onClick={async () => { await undoPayoff(store, d); toast(po ? `${d.name}: погашение отменено, платежи вернулись в план` : `${d.name}: снова открыт`); }}>{po ? 'Отменить погашение' : 'Открыть снова'}</button>
          </div>
        );
      })}</div>}
      {amt && (
        <Sheet open onClose={() => setAmt(null)}>
          <h3>Платёж: {monthYear(amt.ym)}</h3>
          <span className="mini">{amt.d.name}. Обычный платёж — {money(amt.d.payment)}.</span>
          <input className="field amount" inputMode="decimal" value={amt.sum} aria-label="Сумма" onChange={(e) => setAmt({ ...amt, sum: e.target.value })} />
          <div className="row">
            <button className="btn primary" type="button" onClick={async () => { await setDebtAmount(store, amt.d.id, amt.ym, Number(amt.sum.replace(/\s/g, '').replace(',', '.')) || 0); setAmt(null); }}>Сохранить</button>
            {amt.d.amounts?.[amt.ym] !== undefined && <button className="btn ghost" type="button" onClick={async () => { await setDebtAmount(store, amt.d.id, amt.ym, amt.d.payment); setAmt(null); }}>Вернуть обычный</button>}
          </div>
        </Sheet>
      )}
      {off && (
        <Sheet open onClose={() => setOff(null)}>
          <h3>{off.d.name}: погасить полностью</h3>
          <span className="mini">Сколько заплатила банку. При досрочном погашении сумма обычно меньше остатка в органайзере — проценты пересчитываются; точную смотри в приложении банка.</span>
          <input className="field amount" inputMode="decimal" value={off.sum} aria-label="Сумма погашения" onChange={(e) => setOff({ ...off, sum: e.target.value })} />
          <span className="mini">Кредит закроется, все будущие платежи по нему исчезнут из плана, в текущей выплате появится одна оплаченная строка «полное погашение» и расход на эту сумму. Передумала — «Отменить погашение» в «Закрытых» или сними галочку со строки, и всё вернётся.</span>
          <div className="row">
            <button className="btn primary" type="button" disabled={!(Number(off.sum.replace(/\s/g, '').replace(',', '.')) > 0)} onClick={async () => { const d = off.d; await payOffDebt(store, d, Number(off.sum.replace(/\s/g, '').replace(',', '.'))); setOff(null); toast(`${d.name}: погашен, будущие платежи убраны`); }}>Погасить</button>
            <button className="btn ghost" type="button" onClick={() => setOff(null)}>Отмена</button>
          </div>
        </Sheet>
      )}
      {bank && <BankSheet debt={bank} onClose={() => setBank(null)} />}
      {edit && <DebtSheet key={edit === 'new' ? 'new' : edit.id} debt={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

/** Скрин или список графика из банка → суммы по месяцам, остаток и строки в плане одной кнопкой. */
function BankSheet({ debt, onClose }: { debt: Debt; onClose: () => void }) {
  const store = useStore();
  const toast = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const rows = parseBankSchedule(text, todayIso());
  const payment = usualPayment(rows);
  const total = rows.reduce((a, r) => a + r.sum, 0);
  const file = useFileText(setText);
  const apply = async () => {
    setBusy(true);
    await applyBankSchedule(store, debt, rows, payment);
    toast(`${debt.name}: график обновлён, ${rows.length} ${rows.length === 1 ? 'платёж' : rows.length < 5 ? 'платежа' : 'платежей'}`); onClose();
  };
  return (
    <Sheet open onClose={onClose}>
      <h3>{debt.name}: график из банка</h3>
      <span className="mini">Скрин страницы «Ваши платежи» из приложения банка, PDF графика из банка — или вставь список строками «16.12.2026 9560,77». Проверь месяцы и суммы ниже; текст можно поправить.</span>
      <FileButton read={file.read} />
      {file.ui}
      <textarea className="field" rows={5} value={text} placeholder={'16.12.2026 9560,77\n16.01.2027 12552'} onChange={(e) => setText(e.target.value)} />
      {rows.length > 0 && (
        <div className="cats">
          {rows.map((r) => <div key={r.ym} className="kv mini"><span>{ymTitle(r.ym)}</span><span>{money(r.sum)}</span></div>)}
          <div className="kv"><span>Всего осталось</span><b>{money(total)}</b></div>
          <span className="mini">Станет: остаток {money(total)} (проценты уже внутри платежей, ставка уберётся), обычный платёж {money(payment)}, первый — {monthYear(rows[0].ym)}, последний — {monthYear(rows[rows.length - 1].ym)}. Строки в плане платежей поменяются по этим суммам (оплаченные не трогаю).</span>
        </div>
      )}
      {text.trim() && !rows.length && <span className="msg">Не нашла пар «дата + сумма». Поправь текст или вставь списком.</span>}
      <div className="row">
        <button className="btn primary" type="button" disabled={!rows.length || busy} onClick={apply}>{busy ? 'Обновляю…' : 'Обновить кредит и платежи'}</button>
        <button className="btn ghost" type="button" onClick={onClose}>Отмена</button>
      </div>
    </Sheet>
  );
}

function DebtSheet({ debt, onClose }: { debt: Debt | null; onClose: () => void }) {
  const store = useStore();
  const toast = useToast();
  const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.')) || 0;
  const [name, setName] = useState(debt?.name || '');
  const [balance, setBalance] = useState(debt ? String(debt.balance) : '');
  const [payment, setPayment] = useState(debt ? String(debt.payment) : '');
  const [rate, setRate] = useState(debt?.rate ? String(debt.rate) : '');
  const [key] = useState<PayKey>(debt?.key || 'zp');
  const [lead, setLead] = useState<number | undefined>(debt?.lead);
  const [due, setDue] = useState(debt?.dueDay ? String(debt.dueDay) : '');
  const dueDay = Math.min(31, Math.max(1, Number(due) || 0)) || undefined;
  const [inPlan, setInPlan] = useState(debt?.inPlan ?? true);
  const [first, setFirst] = useState(debt?.firstYm || ymShift(todayIso().slice(0, 7), 1));
  const [busy, setBusy] = useState(false);
  const ok = name.trim() && num(balance) >= 0 && num(payment) > 0;
  const firstPay = scheduleStart(store, { key, id: debt?.id || 'new', firstYm: first, dueDay, lead });
  const opts = payoutOptions(firstPay, dueDay, (nominal) => payDay(nominal, store.settings.payroll ?? DEFAULT_PAYROLL));
  const sel = lead ?? leadOf({ key, dueDay }, firstPay);
  const dueLabel = dueDay ? `${dueDay} ${MON[Number(firstPay.slice(5, 7)) - 1]}` : `конца ${MON[Number(firstPay.slice(5, 7)) - 1]}`;
  const preview = ok ? schedule({ balance: num(balance), payment: num(payment), rate: num(rate) || null, amounts: debt?.amounts }, scheduleStart(store, { key, id: debt?.id || 'new', firstYm: first, dueDay, lead })) : [];
  const save = async () => {
    if (!ok || busy) return;
    setBusy(true);
    const b = num(balance);
    await saveDebt(store, {
      id: debt?.id || crypto.randomUUID(), name: name.trim(), balance: b,
      balanceAt: debt && debt.balance === b ? debt.balanceAt : todayIso(),
      payment: num(payment), rate: num(rate) || null, key: opts[sel].key, lead: sel, inPlan, closed: b <= 0, firstYm: first, amounts: debt?.amounts, dueDay,
    });
    toast(inPlan && b > 0 ? 'Сохранено, платёж вписан в план' : 'Сохранено');
    onClose();
  };
  return (
    <Sheet open onClose={onClose}>
      <h3>{debt ? debt.name : 'Новый долг'}</h3>
      <label className="lbl" style={{ flex: 'none' }}>Название<input className="field" value={name} placeholder="Кредитка Т-банк, рассрочка на ноутбук…" onChange={(e) => setName(e.target.value)} /></label>
      <div className="row">
        <label className="lbl">Остаток сейчас, ₽<input className="field" inputMode="decimal" value={balance} onChange={(e) => setBalance(e.target.value)} /></label>
        <label className="lbl">Платёж в месяц, ₽<input className="field" inputMode="decimal" value={payment} onChange={(e) => setPayment(e.target.value)} /></label>
      </div>
      <label className="lbl" style={{ flex: 'none' }}>Ставка, % годовых (если есть)<input className="field" inputMode="decimal" value={rate} placeholder="0 — без процентов" onChange={(e) => setRate(e.target.value)} /></label>
      <div className="row">
        <label className="lbl">Первый платёж — месяц<input className="field" type="month" value={first} onChange={(e) => setFirst(e.target.value)} /></label>
        <label className="lbl">Внести до числа<input className="field" inputMode="numeric" value={due} placeholder="например, 16" onChange={(e) => setDue(e.target.value.replace(/\D/g, '').slice(0, 2))} /></label>
      </div>
      <span className="lbl-t">С какой выплаты платить{opts[0] ? ` платёж до ${dueLabel}` : ''}</span>
      <select className="field" value={sel} aria-label="С какой выплаты платить" onChange={(e) => setLead(Number(e.target.value))}>
        {opts.map((o) => <option key={o.lead} value={o.lead}>{PAY[o.key].name} · {absDate(o.date)}{o.lead === 0 ? ' (ближайшая до срока)' : ''} — {payoutHint(store, o)}</option>)}
      </select>
      <span className="mini">Так будет каждый месяц: та же по счёту выплата до срока.</span>
      {!dueDay && <span className="mini">Впиши срок из графика банка — тогда покажу точные даты выплат до него и платёж встанет в нужную выплату.</span>}
      <label className="toggle-row"><input type="checkbox" className="check" checked={inPlan} onChange={(e) => setInPlan(e.target.checked)} /><span>Вписать в предстоящие платежи<br /><small className="mini">появится в плане каждого месяца; оплатишь — остаток уменьшится сам</small></span></label>
      {preview.length > 0 && <span className="mini">Платежи с {monthYear(preview[0].ym)} по {monthYear(preview[preview.length - 1].ym)} · всего {preview.length}{num(rate) ? `, проценты всего ≈ ${money(preview.reduce((a, r) => a + r.interest, 0))}` : ''}</span>}
      {ok && !preview.length && num(balance) > 0 && <span className="err">Платёж не покрывает проценты — долг так не погасится.</span>}
      <span className="mini">Банк показывает другой остаток — просто впиши его сюда, график пересчитается.</span>
      <div className="row">
        <button className="btn primary" type="button" disabled={!ok || busy} onClick={save}>{busy ? 'Сохраняю…' : 'Сохранить'}</button>
        <span style={{ flex: 1 }} />
        {debt && <button className="btn ghost danger" type="button" onClick={async () => { await deleteDebt(store, debt); onClose(); }}>Удалить</button>}
      </div>
    </Sheet>
  );
}
