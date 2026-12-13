// Настройки зарплаты: из чего считаются аванс, расчёт за месяц и отпускные. Цифры — из расчётного листка.
import { useState } from 'react';
import { useApp } from '../lib/context';
import { useStore } from '../lib/store';
import { absDate, money, todayIso, ymTitle } from '../lib/dates';
import { periodOf, nextPeriod } from '../lib/money';
import { payoutFor } from '../lib/moneyActions';
import { DEFAULT_PAYROLL, payrollReady, vacationPayments, type Payroll, type Vacation } from '../lib/payroll';
import { Hero, Sheet, useToast } from '../components/ui';
import { imageForAi } from '../lib/actions';
import { callFn } from '../lib/supabase';
import { fileFromZip, NeedPassword, pdfText } from '../lib/fileText';
import { calendarDays, mergeVacations, parseVacationSchedule, payrollChanges, vacationPaysFor } from '../lib/vacationSchedule';

export function PayrollCard() {
  const store = useStore();
  const toast = useToast();
  const [p, setP] = useState<Payroll>(() => ({ ...DEFAULT_PAYROLL, ...store.settings.payroll, vacations: [...(store.settings.payroll?.vacations || [])] }));
  const num = (k: keyof Payroll) => (
    <input className="field" type="number" inputMode="decimal" value={(p[k] as number) || ''} onChange={(e) => setP({ ...p, [k]: Number(e.target.value.replace(',', '.')) || 0 })} />
  );
  const setVac = (i: number, patch: Partial<Vacation>) => setP({ ...p, vacations: p.vacations.map((v, j) => (j === i ? { ...v, ...patch } : v)) });
  const save = async () => {
    const vacations = p.vacations.filter((v) => v.start && v.end && v.end >= v.start).sort((a, b) => a.start.localeCompare(b.start));
    await store.saveSettings({ payroll: { ...p, vacations } });
    toast('Сохранено — суммы выплат пересчитаны');
  };
  const saved = store.settings.payroll;
  const [sched, setSched] = useState(false);
  const now = periodOf(todayIso());
  const preview = payrollReady(saved) ? [now, nextPeriod(now), nextPeriod(nextPeriod(now))].map((q) => ({ q, po: payoutFor(store, q) })) : [];
  const vacPays = saved ? vacationPayments(saved).filter((v) => v.date >= todayIso()) : [];
  return (
    <div className="card">
      <div className="card-t">Зарплата и отпуска</div>
      <span className="mini">По этим цифрам приложение само считает аванс, зарплату и отпускные — как в расчётном листке. Сумму, которая пришла на самом деле, отмечаешь в «Деньгах», и следующая выплата пересчитывается от неё.</span>
      <div className="row">
        <label className="lbl">Оклад, ₽{num('oklad')}</label>
        <label className="lbl">Районный + северная, %{num('northPct')}</label>
      </div>
      <div className="row">
        <label className="lbl">НПО в месяц, ₽{num('npo')}</label>
        <label className="lbl">НДФЛ, %{num('ndflPct')}</label>
      </div>
      <div className="row">
        <label className="lbl">Часов в пн–чт{num('hoursMonThu')}</label>
        <label className="lbl">Часов в пт{num('hoursFri')}</label>
      </div>
      <label className="lbl" style={{ flex: 'none' }}>Средний дневной заработок для отпускных, ₽
        {num('avgDaily')}
        <span className="mini">Из последнего листка с отпуском: сумма «Отпуск основной» ÷ число дней.</span>
      </label>
      <span className="lbl-t">Отпуска</span>
      {p.vacations.map((v, i) => (
        <div key={i} className="row" style={{ flexWrap: 'nowrap' }}>
          <input className="field" type="date" aria-label="Начало отпуска" value={v.start} onChange={(e) => setVac(i, { start: e.target.value })} />
          <span className="mini">—</span>
          <input className="field" type="date" aria-label="Конец отпуска" value={v.end} onChange={(e) => setVac(i, { end: e.target.value })} />
          <button className="x" type="button" aria-label="Убрать отпуск" onClick={() => setP({ ...p, vacations: p.vacations.filter((_, j) => j !== i) })}>×</button>
        </div>
      ))}
      <div className="row">
        <button className="btn ghost" type="button" style={{ paddingInline: 0 }} onClick={() => setP({ ...p, vacations: [...p.vacations, { start: '', end: '' }] })}>+ отпуск</button>
        <button className="btn" type="button" onClick={() => setSched(true)}>📄 Загрузить график отпусков</button>
      </div>
      <button className="btn primary" type="button" onClick={save}>Сохранить</button>
      {preview.length > 0 && (
        <div className="card" style={{ background: 'var(--field)', gap: 4, padding: 12 }}>
          <span className="lbl-t">Ближайшие выплаты</span>
          {preview.map(({ q, po }) => <div key={q.ym + q.key} className="kv mini"><span>{q.key === 'avans' ? 'Аванс' : 'Зарплата'} · {absDate(po.date)}{po.source === 'actual' ? ' · пришло' : po.source === 'fixed' ? ' · введено' : ''}</span><b>{money(po.amount)}</b></div>)}
          {vacPays.map((v) => <div key={v.date} className="kv mini"><span>Отпускные · {absDate(v.date)}</span><b>{money(v.amount)}</b></div>)}
        </div>
      )}
      {sched && <VacationSheet payroll={p} onClose={() => setSched(false)} onApply={(vacations) => setP({ ...p, vacations })} />}
    </div>
  );
}

const plural = (n: number, a: string, b: string, c: string) => (n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c);
const ddmm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

/** График отпусков из PDF, архива, фото или текста → отпуска года и пересчёт аванса, зарплаты и отпускных. */
function VacationSheet({ payroll, onClose, onApply }: { payroll: Payroll; onClose: () => void; onApply: (v: Vacation[]) => void }) {
  const store = useStore();
  const toast = useToast();
  const [text, setText] = useState('');
  const [state, setState] = useState('');
  const [zip, setZip] = useState<File | null>(null);
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const { year, vacations } = parseVacationSchedule(text, todayIso());
  const before = payroll.vacations.filter((v) => v.start && v.end);
  const after = mergeVacations(before, year, vacations);
  const changes = vacations.length && payroll.oklad ? payrollChanges(payroll, before, after) : [];
  const pays = vacations.length ? vacationPaysFor(payroll, vacations) : [];
  const total = vacations.reduce((a, v) => a + calendarDays(v), 0);

  const read = async (f: File, password?: string) => {
    try {
      if (/\.zip$/i.test(f.name) || f.type.includes('zip')) {
        setState('Открываю архив…');
        let inner: File;
        try { inner = await fileFromZip(f, password); } catch (e) {
          if (e instanceof NeedPassword) { setZip(f); setState(password ? 'Пароль не подошёл — проверь и нажми «Открыть».' : 'Архив под паролем — впиши пароль.'); return; }
          throw e;
        }
        setZip(null);
        return read(inner);
      }
      if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') {
        setState('Читаю PDF…');
        const t = await pdfText(await f.arrayBuffer());
        if (t.trim()) { setText(t); setState(''); return; }
        setState('В PDF нет текста (это скан) — сфотографируй или сделай скрин страницы и загрузи картинку.'); return;
      }
      setState('Читаю график с картинки…');
      const img = await imageForAi(f);
      const res = await callFn<{ text: string }>('assistant', { mode: 'ocr', text: '', image: { data: img.data, mime: img.mime } });
      setText(res.text || ''); setState(res.text ? '' : 'На картинке не нашлось текста.');
    } catch (e) { setState((e as Error).message); }
  };

  const apply = async () => {
    setBusy(true);
    const cur = store.settings.payroll ?? payroll;
    const next = mergeVacations((cur.vacations || []).filter((v) => v.start && v.end), year, vacations);
    await store.saveSettings({ payroll: { ...cur, vacations: next } });
    onApply(next);
    toast(`Отпуска на ${year} сохранены — выплаты пересчитаны`);
    onClose();
  };

  return (
    <Sheet open onClose={onClose}>
      <h3>График отпусков</h3>
      <span className="mini">PDF из почты, архив (можно с паролем), скрин или фото — или вставь даты строками «24.02 - 26.02». Отпуска этого года заменятся новыми, аванс, зарплата и отпускные пересчитаются.</span>
      <label className="btn" style={{ alignSelf: 'flex-start' }}>📄 Выбрать файл<input type="file" accept=".pdf,.zip,application/pdf,application/zip,image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); e.target.value = ''; }} /></label>
      {zip && (
        <div className="row">
          <input className="field" type="password" autoComplete="off" placeholder="Пароль архива" value={pass} onChange={(e) => setPass(e.target.value)} />
          <button className="btn" type="button" disabled={!pass} onClick={() => read(zip, pass)}>Открыть</button>
        </div>
      )}
      {state && <span className="msg">{state}</span>}
      {(text || !zip) && <textarea className="field" rows={4} value={text} placeholder={'24.02 - 26.02\n05.04 - 18.04'} onChange={(e) => setText(e.target.value)} />}
      {vacations.length > 0 && (
        <div className="cats">
          <span className="lbl-t">Отпуска на {year}: {total} {plural(total, 'день', 'дня', 'дней')}</span>
          {vacations.map((v) => {
            const pay = pays.find((x) => x.vacation.start === v.start);
            const n = calendarDays(v);
            return <div key={v.start} className="kv mini"><span>{ddmm(v.start)}{v.end !== v.start ? ` – ${ddmm(v.end)}` : ''} · {n} {plural(n, 'день', 'дня', 'дней')}</span><span>{pay ? `${money(pay.amount)} · ${ddmm(pay.date)}` : ''}</span></div>;
          })}
          {!payroll.avgDaily && <span className="msg">Отпускные не посчитаются: заполни «Средний дневной заработок» в карточке «Зарплата и отпуска».</span>}
          {payroll.avgDaily > 0 && <span className="mini">Справа — отпускные на руки и день, когда придут (четверг перед отпуском). Всего {money(pays.reduce((a, x) => a + x.amount, 0))}.</span>}
          {changes.length > 0 && <span className="lbl-t">Как изменятся аванс и зарплата</span>}
          {changes.map((c) => (
            <div key={c.ym} className="mini">
              <b>{ymTitle(c.ym)}</b>
              {c.avans[0] !== c.avans[1] && <div className="kv"><span>Аванс 28-го</span><span>{money(c.avans[0])} → <b>{money(c.avans[1])}</b></span></div>}
              {c.zp[0] !== c.zp[1] && <div className="kv"><span>Зарплата 13-го следующего</span><span>{money(c.zp[0])} → <b>{money(c.zp[1])}</b></span></div>}
            </div>
          ))}
          {!payroll.oklad && <span className="msg">Заполни оклад — тогда покажу, как изменятся аванс и зарплата.</span>}
        </div>
      )}
      {text.trim() && !vacations.length && <span className="msg">Не нашла периодов вида «24.02 - 26.02». Поправь текст.</span>}
      <div className="row">
        <button className="btn primary" type="button" disabled={!vacations.length || busy} onClick={apply}>{busy ? 'Сохраняю…' : `Сохранить отпуска на ${year}`}</button>
        <button className="btn ghost" type="button" onClick={onClose}>Отмена</button>
      </div>
    </Sheet>
  );
}

/** «Деньги → Зарплата и отпуска»: всё, из чего считаются выплаты, и лимит на Вайлдберриз. */
export function PayrollScreen() {
  const store = useStore();
  const { go } = useApp();
  return (
    <>
      <Hero color="green" title="Зарплата и отпуска" onBack={() => go({ name: 'money' })} />
      <PayrollCard />
      <div className="card">
        <div className="card-t">Лимит на Вайлдберриз</div>
        <label className="lbl" style={{ flex: 'none' }}>В месяц, ₽
          <input className="field" type="number" inputMode="numeric" defaultValue={store.settings.wbLimit ?? 12000} onBlur={(e) => store.saveSettings({ wbLimit: Number(e.target.value) || 0 })} />
        </label>
      </div>
    </>
  );
}
