// «Сегодня»: полоса недели, чек-лист здоровья, лента дня (дела + события календаря + выплаты), плитки сфер.
import { useRef, useState, type ReactNode } from 'react';
import { useStore } from '../lib/store';
import { useApp } from '../lib/context';
import { classify, isCancelled, SUB_NUM } from '../lib/gcal';
import { addDays, cap1, greeting, iso, MON, MON_N, money, parseIso, plural, todayIso, WD, WD_FULL } from '../lib/dates';
import { nextPeriod, PAY, periodOf, type Period } from '../lib/money';
import { vacationPayments } from '../lib/payroll';
import { payoutFor, summaryFor } from '../lib/moneyActions';
import type { Income, Item } from '../lib/types';
import { CHECK, Icon, Sheet, sc, useToast } from '../components/ui';
import { TaskCard } from '../components/Rows';
import { Tiles } from './Areas';
import { HealthStrip } from './Health';
import { IncomeSheet, openMoneyTab, PayoutSheet } from './Money';
import { BonusSheet } from './Bonus';
import { bonusSummary, type Bonus } from '../lib/bonus';
import { itemsOn, starOn, starsCount, type MonthPlan } from '../lib/monthPlan';

type Row = { key: string; node: ReactNode };

export function Today() {
  const store = useStore();
  const { events, gError, gConnected, openItem, openEvent, go } = useApp();
  const toast = useToast();
  const tKey = todayIso();
  const [day, setDay] = useState(tKey);
  const [payout, setPayout] = useState<Period | null>(null);
  const [undated, setUndated] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [vacIncome, setVacIncome] = useState<Partial<Income> | null>(null);
  const [planEdit, setPlanEdit] = useState(false);
  const [bonus, setBonus] = useState<Bonus | null>(null);
  // План месяца с звёздочками («Новогодний декабрь») выключен по просьбе: код оставлен, включается флагом monthPlanOn.
  const mp: MonthPlan | undefined = store.settings.monthPlanOn ? store.settings.monthPlan : undefined;
  const inPlanMonth = !!mp && day.slice(0, 7) === mp.ym;
  const togglePlan = (text: string) => {
    if (!mp) return;
    const cur = new Set(mp.done[day] || []);
    if (cur.has(text)) cur.delete(text); else cur.add(text);
    const next = { ...mp, done: { ...mp.done, [day]: [...cur] } };
    store.saveSettings({ monthPlan: next });
    if (!starOn(mp, day) && starOn(next, day)) toast(`★ День засчитан! ${starsCount(next)} из ${next.goal}`);
  };
  const x0 = useRef<number | null>(null);
  // Вид «Неделя» или «Месяц» — запоминается на этом телефоне.
  const [mode, setModeRaw] = useState<'week' | 'month'>(() => { try { return localStorage.getItem('org.today.mode') === 'month' ? 'month' : 'week'; } catch { return 'week'; } });
  const setMode = (m: 'week' | 'month') => { setModeRaw(m); try { localStorage.setItem('org.today.mode', m); } catch { /* не обязательно */ } };

  const d = parseIso(day);
  const monday = addDays(d, -((d.getDay() + 6) % 7));
  const week = Array.from({ length: 7 }, (_, i) => iso(addDays(monday, i)));
  const shiftWeek = (n: number) => setDay(iso(addDays(d, n * 7)));
  const shiftMonth = (n: number) => { const m = new Date(d.getFullYear(), d.getMonth() + n, 1); setDay(iso(m)); };
  const shift = (n: number) => (mode === 'month' ? shiftMonth(n) : shiftWeek(n));
  const m1 = new Date(d.getFullYear(), d.getMonth(), 1);
  const gridStart = addDays(m1, -((m1.getDay() + 6) % 7));
  const gridDays = Array.from({ length: 42 }, (_, i) => iso(addDays(gridStart, i)));
  const monthDays = gridDays.slice(0, Math.ceil((gridDays.filter((x) => x <= iso(new Date(d.getFullYear(), d.getMonth() + 1, 0))).length) / 7) * 7);
  const rel = Math.round((d.getTime() - parseIso(tKey).getTime()) / 864e5);
  const title = rel === 0 ? 'Сегодня' : rel === 1 ? 'Завтра' : rel === -1 ? 'Вчера' : `${cap1(WD_FULL[d.getDay()])}, ${d.getDate()} ${MON[d.getMonth()]}`;

  const areaOf = (id: string | null) => store.areas.find((a) => a.id === id);
  const tasksOn = (x: string) => store.items.filter((t) => t.kind === 'task' && t.due_date === x);
  const eventsOn = (x: string) => (events || []).filter((e) => e.day === x);
  const overdue = store.items.filter((t) => t.kind === 'task' && !t.done && t.due_date && t.due_date < tKey);
  const toggle = (t: Item) => store.update('items', { id: t.id }, t.done ? { done: false, done_at: null } : { done: true, done_at: new Date().toISOString() });

  const taskRow = (t: Item, late = false) => {
    const a = areaOf(t.area_id), p = store.projects.find((x) => x.id === t.project_id), due = t.due_date ? parseIso(t.due_date) : null;
    return (
      <div className={'tl' + (t.done ? ' done' : '')} style={sc(a?.color || 'gray')}>
        <span className={'tm' + (late ? ' late' : '')}>{late ? 'долг' : t.due_time || '—'}</span>
        <button type="button" className="mk" aria-label={(t.done ? 'Вернуть: ' : 'Сделано: ') + t.title} onClick={() => toggle(t)}>{t.done ? CHECK : null}</button>
        <button type="button" className="tx" onClick={() => openItem(t)}>
          <b>{t.title}</b>
          <small>{a?.name || 'Без сферы'}{p ? ` · ${p.name}` : ''}{late && due ? <span className="mut"> · было на {due.getDate()} {MON[due.getMonth()]}</span> : null}</small>
        </button>
      </div>
    );
  };

  const rows: Row[] = [];
  // Сделанное уходит из ленты; посмотреть можно, раскрыв «Сделано».
  const doneOnDay = store.items.filter((t) => t.kind === 'task' && t.done && (t.due_date === day || (!t.due_date && t.done_at?.slice(0, 10) === day) || (day === tKey && t.done_at?.slice(0, 10) === tKey)));
  for (const t of tasksOn(day)) if (!t.done) rows.push({ key: '1' + (t.due_time || '00:00'), node: taskRow(t) });
  if (day === tKey) for (const t of overdue) rows.push({ key: '0' + t.due_date, node: taskRow(t, true) });
  for (const e of eventsOn(day)) {
    const c = classify(e, store.event_links, store.areas, store.projects);
    const a = areaOf(c.area), cancel = isCancelled(e.title), num = e.title.match(SUB_NUM)?.[1];
    rows.push({ key: (cancel ? '3' : '1') + (e.time || '00:00'), node: (
      <div className={'tl' + (cancel ? ' cancel' : '')} style={sc(a?.color || 'gray')}>
        <span className="tm">{e.time || 'весь день'}</span>
        <span className="mk ev">{num || ''}</span>
        <button type="button" className="tx" onClick={() => openEvent(e)}><b>{e.title}</b><small>{a?.name || 'Календарь'}<span className="mut">{e.endTime ? ` · до ${e.endTime}` : ''} · календарь</span></small></button>
      </div>
    ) });
  }
  // День выплаты: подтвердить сумму, потом — перейти к платежам.
  // Выплата показывается в день, когда реально приходит (28-е или 13-е, а если выходной — рабочий день раньше).
  const per = [periodOf(day), nextPeriod(periodOf(day))].find((q) => payoutFor(store, q).date === day);
  if (per) {
    const s = summaryFor(store, per, tKey);
    rows.push({ key: '0', node: (
      <div className="tl">
        <span className="tm">выплата</span><span className="mk money">₽</span>
        <span className="tx">
          <b>{PAY[per.key].name} {money(s.expected)}{s.received ? ' пришёл' : ''}</b>
          <small><span className="mut">{s.rows.length} {plural(s.rows.length, 'платёж', 'платежа', 'платежей')} · осталось оплатить {money(s.left)}</span></small>
          {!s.received ? <button className="pill" type="button" onClick={() => setPayout(per)}>Пришёл? Подтвердить сумму</button>
            : s.left > 0 ? <button className="pill" type="button" onClick={() => go({ name: 'money' })}>Оплатить</button> : null}
        </span>
      </div>
    ) });
  }
  // Отпускные — в четверг перед отпуском, пока не отмечено, что пришли.
  for (const v of store.settings.payroll ? vacationPayments(store.settings.payroll) : []) {
    if (v.date !== day || store.incomes.some((i) => i.source === 'Отпускные' && Math.abs(parseIso(i.got_on).getTime() - parseIso(v.date).getTime()) <= 10 * 864e5)) continue;
    rows.push({ key: '0', node: (
      <div className="tl">
        <span className="tm">выплата</span><span className="mk money">₽</span>
        <span className="tx">
          <b>Отпускные ≈{money(v.amount)}</b>
          <small><span className="mut">{v.days} {plural(v.days, 'день', 'дня', 'дней')} отпуска с {parseIso(v.vacation.start).getDate()} {MON[parseIso(v.vacation.start).getMonth()]}</span></small>
          <button className="pill" type="button" onClick={() => setVacIncome({ what: 'Отпускные', source: 'Отпускные', amount: Math.round(v.amount), got_on: v.date, target: 'reserve' })}>Пришли? Отметить и распределить</button>
        </span>
      </div>
    ) });
  }
  // Премия в свой день: подтвердить, что пришла, и распределить в «Деньгах».
  for (const b of store.settings.bonuses || []) {
    if (b.date !== day) continue;
    const left = b.rows.filter((r) => !r.paid).length;
    if (b.got && !left) continue;
    rows.push({ key: '0', node: (
      <div className="tl">
        <span className="tm">премия</span><span className="mk money">🎁</span>
        <span className="tx">
          <b>{b.name} {b.got ? '' : '≈'}{money(b.amount)}{b.got ? ' пришла' : ''}</b>
          <small><span className="mut">{b.rows.length ? `распределено ${money(bonusSummary(b).planned)} · осталось отметить ${left}` : 'ещё не распределена'}</span></small>
          {!b.got ? <button className="pill" type="button" onClick={() => setBonus(b)}>Пришла? Подтвердить сумму</button>
            : <button className="pill" type="button" onClick={() => { openMoneyTab('plan'); go({ name: 'money' }); }}>Распределить</button>}
        </span>
      </div>
    ) });
  }
  for (const it of itemsOn(mp, day)) rows.push({ key: '1' + (it.time || '00:00'), node: (
    <div className={'tl xmas' + (it.done ? ' done' : '')}>
      <span className="tm">{it.time || '—'}</span>
      <button type="button" className="mk" aria-label={(it.done ? 'Вернуть: ' : 'Сделано: ') + it.title} onClick={() => togglePlan(it.text)}>{it.done ? CHECK : null}</button>
      <button type="button" className="tx" onClick={() => setPlanEdit(true)}><b>{it.title}</b><small>❄ план декабря</small></button>
    </div>
  ) });
  rows.sort((a, b) => a.key.localeCompare(b.key));

  const openCount = tasksOn(day).filter((t) => !t.done).length + new Set(eventsOn(day).filter((e) => !isCancelled(e.title)).map((e) => e.id)).size + (day === tKey ? overdue.length : 0);
  const leftover = day === tKey ? [...overdue, ...tasksOn(tKey).filter((t) => !t.done)] : [];
  const moveAll = async () => {
    const tomorrow = iso(addDays(parseIso(tKey), 1));
    await Promise.all(leftover.map((t) => store.update('items', { id: t.id }, { due_date: tomorrow })));
    toast(`${leftover.length} ${plural(leftover.length, 'дело перенесено', 'дела перенесены', 'дел перенесено')} на завтра`);
  };
  const noDate = store.items.filter((t) => t.kind === 'task' && !t.done && !t.due_date);
  // Коротко, что стоит на день: дни рождения первыми, потом по времени.
  const dayBits = (x: string) => {
    const bits: { key: string; text: string; color: string; bday?: boolean }[] = [];
    for (const e of eventsOn(x)) {
      if (isCancelled(e.title)) continue;
      const c = classify(e, store.event_links, store.areas, store.projects);
      const a = areaOf(c.area);
      const bday = /день рожд|🎂|д\.?\s?р\.?\b/i.test(e.title) || a?.name === 'Дни рождения';
      bits.push({ key: (bday ? '0' : '1') + (e.time || '00:00'), text: bday ? '🎂 ' + shortBday(e.title) : shortTitle(e.title), color: a?.color || 'gray', bday });
    }
    for (const t of tasksOn(x)) if (!t.done) bits.push({ key: '1' + (t.due_time || '99'), text: shortTitle(t.title), color: areaOf(t.area_id)?.color || 'gray' });
    return bits.sort((p, q) => p.key.localeCompare(q.key));
  };
  const busy = (x: string) => tasksOn(x).filter((t) => !t.done).length + new Set(eventsOn(x).filter((e) => !isCancelled(e.title)).map((e) => e.id)).size;

  return (
    <>
      <div className="topbar">
        <div className="hello">
          <span className="date">{cap1(WD_FULL[new Date().getDay()])}, {new Date().getDate()} {MON[new Date().getMonth()]}</span>
          <h1 className="h">{greeting()}</h1>
        </div>
        <button className="ibtn" type="button" aria-label="Настройки" style={{ background: 'var(--surface)' }} onClick={() => go({ name: 'settings' })}><Icon name="gear" /></button>
      </div>
      <HealthStrip />
      <div className="week-nav">
        <button className="ibtn" type="button" aria-label={mode === 'month' ? 'Прошлый месяц' : 'Прошлая неделя'} onClick={() => shift(-1)}><Icon name="back" /></button>
        <button className="btn ghost" type="button" style={{ padding: 0 }} onClick={() => setDay(tKey)}>{mode === 'month' ? `${MON_N[d.getMonth()]} ${d.getFullYear()}` : `${monday.getDate()} ${MON[monday.getMonth()]} — ${addDays(monday, 6).getDate()} ${MON[addDays(monday, 6).getMonth()]}`}</button>
        <button className="ibtn" type="button" aria-label={mode === 'month' ? 'Следующий месяц' : 'Следующая неделя'} onClick={() => shift(1)}><Icon name="next" /></button>
      </div>
      <div className="seg" role="group" aria-label="Вид">
        <button type="button" aria-pressed={mode === 'week'} onClick={() => setMode('week')}>Неделя</button>
        <button type="button" aria-pressed={mode === 'month'} onClick={() => setMode('month')}>Месяц</button>
      </div>
      {mode === 'month' ? (
        <div className="month" role="group" aria-label="Дни месяца"
          onTouchStart={(e) => { x0.current = e.touches[0].clientX; }}
          onTouchEnd={(e) => { if (x0.current == null) return; const dx = e.changedTouches[0].clientX - x0.current; x0.current = null; if (Math.abs(dx) > 50) shift(dx < 0 ? 1 : -1); }}>
          {['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'].map((w) => <span key={w} className="mh">{w}</span>)}
          {monthDays.map((x) => {
            const list = dayBits(x);
            const out = x.slice(0, 7) !== day.slice(0, 7);
            return (
              <button key={x} type="button" className={'md' + (x === tKey ? ' today' : '') + (out ? ' out' : '')} aria-pressed={x === day} onClick={() => setDay(x)}
                aria-label={`${parseIso(x).getDate()} ${MON[parseIso(x).getMonth()]}: ${list.length ? list.map((b) => b.text).join(', ') : 'ничего'}`}>
                <b>{parseIso(x).getDate()}{starOn(mp, x) ? <i className="star">★</i> : null}</b>
                {list.slice(0, 3).map((b, i) => <span key={i} className={'mb' + (b.bday ? ' bd' : '')} style={sc(b.color)}>{b.text}</span>)}
                {list.length > 3 && <span className="more">+{list.length - 3}</span>}
              </button>
            );
          })}
        </div>
      ) : (
      <div className="week" role="group" aria-label="Дни недели"
        onTouchStart={(e) => { x0.current = e.touches[0].clientX; }}
        onTouchEnd={(e) => { if (x0.current == null) return; const dx = e.changedTouches[0].clientX - x0.current; x0.current = null; if (Math.abs(dx) > 50) shift(dx < 0 ? 1 : -1); }}>
        {week.map((x) => (
          <button key={x} type="button" className={'wd' + (x === tKey ? ' today' : '')} aria-pressed={x === day} onClick={() => setDay(x)}>
            {WD[parseIso(x).getDay()]}<b>{parseIso(x).getDate()}{starOn(mp, x) ? <i className="star">★</i> : null}</b><span className="dots">{Array.from({ length: Math.min(3, busy(x)) }, (_, i) => <i key={i} />)}</span>
          </button>
        ))}
      </div>
      )}
      {inPlanMonth && mp && (
        <button type="button" className="advent" onClick={() => setPlanEdit(true)}>
          <span className="advent-t">🎄 Новогодний декабрь · ★ {starsCount(mp)} из {mp.goal} до подарка: {mp.gift}</span>
          <span className="advent-cal">{Object.keys(mp.days).sort().map((x) => <i key={x} className={(starOn(mp, x) ? 'on' : '') + (x === tKey ? ' now' : '')}>{starOn(mp, x) ? '★' : parseIso(x).getDate()}</i>)}</span>
        </button>
      )}
      <div className="daytitle">
        <b>{title}</b>
        <span>{openCount ? `${openCount} ${plural(openCount, 'дело', 'дела', 'дел')}` : rows.length || doneOnDay.length ? 'всё сделано' : ''}</span>
      </div>
      <div className="timeline">
        {rows.map((r, i) => <div key={i} style={{ display: 'contents' }}>{r.node}</div>)}
        {!rows.length && <div className="empty">{doneOnDay.length ? 'Всё сделано. Можно отдыхать или взять что-то из «Без срока».' : events == null && gConnected !== false ? 'Загружаю календарь…' : 'Свободный день. Можно взять что-то из «Без срока».'}</div>}
      </div>
      {doneOnDay.length > 0 && <button type="button" className="paidtoggle" style={{ background: 'var(--surface)' }} aria-expanded={showDone} onClick={() => setShowDone(!showDone)}><span>Сделано · {doneOnDay.length}</span><b>{showDone ? '▴' : '▾'}</b></button>}
      {showDone && doneOnDay.length > 0 && <div className="timeline">{doneOnDay.map((t) => <div key={t.id} style={{ display: 'contents' }}>{taskRow(t)}</div>)}</div>}
      {leftover.length > 0 && <button className="btn" type="button" style={{ background: 'var(--surface)' }} onClick={moveAll}>Перенести несделанное на завтра · {leftover.length}</button>}
      {gError ? <span className="mini">Календарь: {gError}</span>
        : gConnected === false ? <button className="btn ghost" type="button" style={{ alignSelf: 'flex-start', paddingInline: 0 }} onClick={() => go({ name: 'settings' })}>Подключить Google Календарь →</button> : null}
      {noDate.length > 0 && <button className="linkrow" type="button" onClick={() => setUndated(true)}><b>Без срока</b><span>{noDate.length} {plural(noDate.length, 'дело', 'дела', 'дел')} ›</span></button>}
      <Tiles />
      {planEdit && mp && <PlanSheet plan={mp} day={day} onClose={() => setPlanEdit(false)} />}
      {bonus && <BonusSheet b={bonus} onClose={() => setBonus(null)} />}
      {payout && <PayoutSheet p={payout} onClose={() => setPayout(null)} />}
      {vacIncome && <IncomeSheet income={null} preset={vacIncome} onClose={() => setVacIncome(null)} />}
      <Sheet open={undated} onClose={() => setUndated(false)}>
        <h3>Без срока</h3>
        <div className="tlist">{noDate.map((t) => <TaskCard key={t.id} t={t} showArea />)}</div>
      </Sheet>
    </>
  );
}

/** «Балет: тренировка №15 из 16» → «Балет №15»; длинное обрезается в клетке. */
function shortTitle(t: string) {
  const num = t.match(SUB_NUM)?.[1];
  const head = t.split(/[:(—–]| - /)[0].trim() || t;
  return num ? `${head} №${num}` : head;
}
/** «День рождения Маши» → «Маши», «🎂 Мама» → «Мама». */
function shortBday(t: string) {
  return t.replace(/🎂/g, '').replace(/день\s+рождения|д\.?\s?р\.?\b/gi, '').replace(/^[\s:,—–-]+|[\s:,—–-]+$/g, '').trim() || 'День рождения';
}

/** План месяца на неделю: по строке на пункт, время в начале по желанию («08:00 Учёба»). */
function PlanSheet({ plan, day, onClose }: { plan: MonthPlan; day: string; onClose: () => void }) {
  const store = useStore();
  const toast = useToast();
  const d0 = parseIso(day);
  const [mon, setMon] = useState(() => addDays(d0, -((d0.getDay() + 6) % 7)));
  const days = Array.from({ length: 7 }, (_, i) => iso(addDays(mon, i))).filter((x) => x.slice(0, 7) === plan.ym);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [gift, setGift] = useState(plan.gift);
  const [goal, setGoal] = useState(String(plan.goal));
  const val = (x: string) => draft[x] ?? (plan.days[x] || []).join('\n');
  const save = async () => {
    const daysNext = { ...plan.days };
    for (const [x, v] of Object.entries(draft)) daysNext[x] = v.split('\n').map((s) => s.trim()).filter(Boolean);
    await store.saveSettings({ monthPlan: { ...plan, days: daysNext, gift: gift.trim() || plan.gift, goal: Number(goal) || plan.goal } });
    toast('План сохранён'); onClose();
  };
  return (
    <Sheet open onClose={onClose}>
      <h3>🎄 План декабря</h3>
      <span className="mini">По строке на пункт, время в начале — по желанию: «08:00 Учёба: Метод». Пункты появятся в ленте дня с галочками. Звёздочка дня — когда отмечено не меньше ¾ пунктов. Балет не пиши — он и так из календаря.</span>
      <div className="week-nav">
        <button className="ibtn" type="button" aria-label="Прошлая неделя" onClick={() => setMon(addDays(mon, -7))}><Icon name="back" /></button>
        <b>{mon.getDate()} {MON[mon.getMonth()]} — {addDays(mon, 6).getDate()} {MON[addDays(mon, 6).getMonth()]}</b>
        <button className="ibtn" type="button" aria-label="Следующая неделя" onClick={() => setMon(addDays(mon, 7))}><Icon name="next" /></button>
      </div>
      {!days.length && <span className="mini">Эта неделя вне месяца плана.</span>}
      {days.map((x) => (
        <label key={x} className="lbl" style={{ flex: 'none' }}>{cap1(WD_FULL[parseIso(x).getDay()])}, {parseIso(x).getDate()} {MON[parseIso(x).getMonth()]}{starOn(plan, x) ? ' ★' : ''}
          <textarea className="field" rows={Math.max(2, val(x).split('\n').length)} value={val(x)} onChange={(e) => setDraft({ ...draft, [x]: e.target.value })} />
        </label>
      ))}
      <div className="row">
        <label className="lbl" style={{ flex: '2 1 160px' }}>Подарок<input className="field" value={gift} onChange={(e) => setGift(e.target.value)} /></label>
        <label className="lbl">Звёздочек нужно<input className="field" inputMode="numeric" value={goal} onChange={(e) => setGoal(e.target.value)} /></label>
      </div>
      <div className="row"><button className="btn primary" type="button" onClick={save}>Сохранить</button><button className="btn ghost" type="button" onClick={onClose}>Отмена</button></div>
    </Sheet>
  );
}
