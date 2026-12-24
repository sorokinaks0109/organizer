// Деньги: вкладки «Сейчас» (баланс на карте, к оплате, траты), «План» (выплаты вперёд), «Итоги»; резерв и итоги по месяцам.
import { useEffect, useState } from 'react';
import { useStore } from '../lib/store';
import { useApp } from '../lib/context';
import { absDate, addDays, cap1, iso, MON, MON_N, MON_SHORT, money, parseIso, plural, todayIso, WD, ymShift, ymTitle } from '../lib/dates';
import { bounds, cardBalance, cardTotal, nextPeriod, PAY, periodOf, prevPeriod, reserveState, rowCost, samePeriod, SAVING_CATS, TRANSFER, type PayKey, type Period } from '../lib/money';
import { syncPreview } from '../lib/planSync';
import { BonusCard, BonusSheet } from './Bonus';
import { bonusHint, expectedIncomes, isVacation, moveDebtRowToBonus, moveRowToBonus, TO_LIVE, type Bonus } from '../lib/bonus';
import { addIncome, confirmPayout, deleteExpense, deleteIncome, addBulkRows, deleteRow, monthOrNew, undoTransfer, moveRowTo, payoutFor, payoutHint, payRow, reserveIn, reserveOut, resetExpected, saveRow, saveRowForward, setExpected, syncForward, summaryFor, unconfirmPayout, unpayRow } from '../lib/moneyActions';
import { payoutOptions, payYmOfDebt, saveDebt, setDebtAmount } from '../lib/debts';
import { DEFAULT_PAYROLL, payDay } from '../lib/payroll';
import { parseBulk } from '../lib/bulk';
import { DEFAULT_PLAN_CATS, DEFAULT_SPEND_CATS, INCOME_SOURCES, type Expense, type Income, type PlanRow } from '../lib/types';
import { CHECK, Hero, Icon, Sheet, useToast } from '../components/ui';

const ADJUST = 'Сверка';
const short = (d: string) => { const x = parseIso(d); return `${x.getDate()} ${MON_SHORT[x.getMonth()]}`; };
const dayLabel = (d: string) => { const x = parseIso(d); return `${x.getDate()} ${MON[x.getMonth()]}, ${WD[x.getDay()]}`; };
const abbr = (s: string) => s.replace(/[^\p{L}]/gu, '').slice(0, 2) || '·';

/** Все категории трат: стандартные, платёжные и свои — без повторов, по алфавиту. */
function useSpendCats() {
  const { settings } = useStore();
  return [...new Set([...DEFAULT_SPEND_CATS, ...(settings.planCats?.length ? settings.planCats : DEFAULT_PLAN_CATS), ...(settings.spendCats || [])])]
    .sort((a, b) => (a === 'Прочее' ? 1 : b === 'Прочее' ? -1 : a.localeCompare(b, 'ru')));
}
export function usePlanCats() {
  const { settings } = useStore();
  return settings.planCats?.length ? settings.planCats : DEFAULT_PLAN_CATS;
}

type Tab = 'now' | 'plan' | 'stats';
let rememberedTab: Tab = 'now';
/** Открыть «Деньги» сразу на нужной вкладке (например, из ленты дня — на «План»). */
export const openMoneyTab = (t: Tab) => { rememberedTab = t; };

/** Деньги — три вкладки: «Сейчас» (баланс на карте, что оплатить, траты), «План» (лента выплат вперёд), «Итоги». */
export function Money() {
  const [tab, setTabState] = useState<Tab>(rememberedTab);
  const setTab = (t: Tab) => { rememberedTab = t; setTabState(t); };
  return (
    <>
      <div className="topbar"><div className="hello"><h1 className="h">Деньги</h1></div></div>
      <div className="seg seg3" role="tablist" aria-label="Раздел">
        {([['now', 'Сейчас'], ['plan', 'План'], ['stats', 'Итоги']] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'now' && <NowTab />}
      {tab === 'plan' && <PlanTab />}
      {tab === 'stats' && <Stats embedded />}
    </>
  );
}

function NowTab() {
  const store = useStore();
  const { go } = useApp();
  const today = todayIso();
  const p = periodOf(today);
  const s = summaryFor(store, p, today);
  const po = payoutFor(store, p);
  const reserve = reserveState(store.money_months, store.incomes);
  const [payout, setPayout] = useState(false);
  const [income, setIncome] = useState<Income | 'new' | Partial<Income> | null>(null);
  const [row, setRow] = useState<PlanRow | 'new' | null>(null);
  const [spend, setSpend] = useState<Expense | 'new' | null>(null);
  const [showPaid, setShowPaid] = useState(false);
  const [showIncome, setShowIncome] = useState(false);
  const [allSpends, setAllSpends] = useState(false);
  const toast = useToast();
  const [check, setCheck] = useState<string | null>(null);
  const [bonusEdit, setBonusEdit] = useState<Bonus | null>(null);
  // На карте сейчас: от суммы, которую вписала сама, плюс-минус всё записанное после.
  const card = cardBalance(store.settings.card, store.incomes, store.expenses);
  // Сверка, сделанная до этой версии, — переводим на новый способ, не меняя показанную сумму.
  useEffect(() => {
    const a = store.settings.card;
    if (a && a.base === undefined && card !== null) store.saveSettings({ card: { ...a, amount: card, base: cardTotal(store.incomes, store.expenses) } });
  }, [store.settings.card, card]); // eslint-disable-line react-hooks/exhaustive-deps
  const setCard = async () => {
    const actual = Number((check || '').replace(/\s/g, '').replace(',', '.'));
    if (!Number.isFinite(actual) || check === null || check.trim() === '') return;
    await store.saveSettings({ card: { amount: actual, at: new Date().toISOString(), base: cardTotal(store.incomes, store.expenses) } });
    setCheck(null);
    toast(card === null ? 'Записала — дальше считаю сама' : actual === card ? 'Сходится' : `Поправила: было ${money(card)}, стало ${money(actual)}`);
  };
  const nextStart = iso(addDays(parseIso(s.end), 1));
  // Обещано с карты до следующей выплаты: неоплаченные платежи периода и неотмеченные строки пришедших премий (кроме «на жизнь»).
  const bonusOut = expectedIncomes(store).filter((b) => b.got && b.date <= s.end).flatMap((b) => b.rows.filter((r) => !r.paid && r.cat !== TO_LIVE)).reduce((a, r) => a + r.sum, 0);
  const reserved = s.left + bonusOut;
  const free = (card ?? 0) + (!s.received ? po.amount : 0) - reserved;

  const inRange = (d: string) => d >= s.start && d <= s.end;
  // Доходы периода: обычные и пришедшие премии/отпускные (переводы резерва и выплата — отдельно).
  const incomes = store.incomes.filter((i) => inRange(i.got_on) && i.source !== TRANSFER && (!i.plan_ref || i.plan_ref.startsWith('prem:')));
  // Премии и отпускные этого периода — карточкой «Поступление» (пришло? куда направить).
  const extras = expectedIncomes(store).filter((b) => inRange(b.date) && (!b.got || b.rows.some((r) => !r.paid)));
  const spends = store.expenses.filter((e) => inRange(e.spent_on) && e.kind !== 'payment').sort((a, b) => (b.spent_on + b.created_at).localeCompare(a.spent_on + a.created_at));
  const shown = allSpends ? spends : spends.slice(0, 8);
  const byDay: [string, Expense[]][] = [];
  for (const e of shown) { const last = byDay[byDay.length - 1]; if (last && last[0] === e.spent_on) last[1].push(e); else byDay.push([e.spent_on, [e]]); }
  const open = s.rows.filter((r) => !r.paid), done = s.rows.filter((r) => r.paid);
  const waiting = !s.received;

  return (
    <>
      <div className="wallet">
        <span className="lbl-t">На карте сейчас</span>
        {card === null
          ? <button type="button" className="btn primary" style={{ alignSelf: 'flex-start' }} onClick={() => setCheck('')}>Впиши, сколько сейчас на карте</button>
          : <button type="button" className={'big-num' + (card < 0 ? ' neg' : '')} style={{ background: 'none', border: 0, padding: 0, textAlign: 'left', color: 'inherit' }} onClick={() => setCheck(String(card))}>{money(card)} <small>✎ поправить</small></button>}
        {card !== null && <>
          {!s.received && po.amount > 0 && <div className="kv"><span>+ придёт {PAY[p.key].name.toLowerCase()} {short(po.date)}</span><b>{money(po.amount)}</b></div>}
          <div className="kv"><span>− отложено на платежи до {short(s.end)}</span><b>{money(reserved)}</b></div>
          <div className="kv" style={{ borderTop: '1px solid var(--line)', paddingTop: 6 }}><span>{free < 0 ? 'Не хватает до' : 'Свободно до'} {short(nextStart)}</span><b style={{ color: free < 0 ? 'var(--danger)' : 'var(--ok)' }}>{money(Math.abs(free))}</b></div>
          {free < 0 && <div className="alert">Перенеси часть платежей на следующую выплату{reserve.balance > 0 ? ` или возьми из резерва (там ${money(reserve.balance)})` : ''}.</div>}
        </>}
        <span className="mini">Оплатила платёж или записала трату — баланс уменьшится сам. Не сходится с банком — нажми на сумму и впиши, сколько на самом деле.</span>
      </div>

      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="addbtn" style={{ flex: 2 }} onClick={() => setSpend('new')}><Icon name="plus" w={2.4} />Трата</button>
        <button type="button" className="addbtn" style={{ flex: 1 }} onClick={() => setIncome('new')}><Icon name="plus" w={2.4} />Доход</button>
      </div>
      <button className="resv" type="button" onClick={() => go({ name: 'reserve' })}>
        <small>Резерв — отложено отдельно</small>
        <b>{money(reserve.balance)}</b>
        <small>отложить или взять на жизнь ›</small>
      </button>

      <div className="block">
        <div className="bh"><h4>К оплате до {short(s.end)}</h4><span>{open.length ? money(s.left) : ''}</span></div>
        {!open.length && !done.length && <div className="empty" style={{ padding: 12 }}>Платежей с этой выплаты нет.</div>}
        {open.map((r) => <PayRow key={r.id} r={r} p={p} onEdit={() => setRow(r)} />)}
        {!open.length && done.length > 0 && <div className="alert ok">Всё оплачено.</div>}
        {done.length > 0 && <button type="button" className="paidtoggle" aria-expanded={showPaid} onClick={() => setShowPaid(!showPaid)}><span>Оплачено {done.length} из {s.rows.length}</span><b>{money(done.reduce((a, r) => a + rowCost(r), 0))} {showPaid ? '▴' : '▾'}</b></button>}
        {showPaid && done.map((r) => <PayRow key={r.id} r={r} p={p} onEdit={() => setRow(r)} />)}
        <button className="btn ghost" type="button" style={{ alignSelf: 'flex-start', paddingInline: 0 }} onClick={() => setRow('new')}>+ платёж</button>
      </div>

      <div className="block">
        <div className="bh"><h4>Траты</h4><span>{money(s.spent + s.saved)}</span></div>
        {byDay.map(([d, list]) => (
          <div key={d}>
            <div className="dayh"><span>{cap1(dayLabel(d))}</span><span>{money(list.reduce((a, e) => a + Number(e.amount), 0))}</span></div>
            {list.map((e) => (
              <button key={e.id} type="button" className={'sprow' + (e.kind === 'saving' ? ' save' : '')} onClick={() => setSpend(e)}>
                <span className="ic">{abbr(e.category)}</span>
                <span>{e.what}<small>{e.kind === 'saving' ? 'отложено' : e.what === e.category ? 'трата' : e.category}{e.wb ? ' · ВБ' : ''}</small></span>
                <span className="sm">{money(e.amount)}</span>
              </button>
            ))}
          </div>
        ))}
        {spends.length > shown.length && <button type="button" className="paidtoggle" onClick={() => setAllSpends(true)}><span>Показать все траты</span><b>ещё {spends.length - shown.length} ▾</b></button>}
        {!spends.length && <div className="empty" style={{ padding: 14 }}>Пока ничего. Скажи в микрофон «такси 342» или нажми «Добавить трату».</div>}
      </div>

      <div className="block">
        <button type="button" className="paidtoggle" style={{ marginTop: 0 }} aria-expanded={showIncome || waiting} onClick={() => setShowIncome(!showIncome)}>
          <span>Доходы периода</span><b>{money(s.income)} {showIncome || waiting ? '▴' : '▾'}</b>
        </button>
        {(showIncome || waiting) && <>
          {!store.settings.payroll?.oklad && <button type="button" className="alert ok" style={{ border: 0, textAlign: 'left', margin: '6px 0' }} onClick={() => go({ name: 'payroll' })}>Заполни оклад и отпуска в «Зарплата и отпуска» — аванс, зарплата и отпускные будут считаться сами ›</button>}
          <div className={'payrow' + (s.received ? ' on' : '')} style={{ ['--d-blue' as string]: 'var(--ok)' }}>
            <button type="button" className="cb" aria-label={`${PAY[p.key].name} пришёл`} onClick={() => setPayout(true)}>{s.received ? CHECK : null}</button>
            <button type="button" className="nm" onClick={() => setPayout(true)}>{PAY[p.key].name}<small>{s.received ? 'пришёл' : `ожидается ${dayLabel(po.date)}`}{po.source === 'forecast' ? ' · по расчёту' : po.source === 'fixed' ? ' · сумма введена' : ''}</small></button>
            <span className="sm" style={{ color: s.received ? 'var(--ok)' : undefined }}>{money(s.expected)}</span>
          </div>
          {incomes.map((i) => (
            <button key={i.id} type="button" className="sprow inc" onClick={() => { const b = i.plan_ref?.startsWith('prem:') ? (store.settings.bonuses || []).find((x) => i.plan_ref === `prem:${x.id}:income`) : null; if (b) setBonusEdit(b); else setIncome(i); }}>
              <span className="ic">+</span>
              <span>{i.what}<small>{i.source} · {short(i.got_on)}{i.target === 'reserve' ? ' · в резерв' : i.target === 'wish' ? ' · в копилку' : ''}</small></span>
              <span className="sm">+{money(i.amount)}</span>
            </button>
          ))}
          <button className="btn ghost" type="button" style={{ alignSelf: 'flex-start', paddingInline: 0 }} onClick={() => setIncome('new')}>+ доход</button>
        </>}
      </div>
      {extras.map((b) => <BonusCard key={b.id} b={b} />)}

      {check !== null && (
        <Sheet open onClose={() => setCheck(null)}>
          <h3>Сколько сейчас на карте</h3>
          <span className="mini">Посмотри в приложении банка и впиши, сколько на карте — без резерва и копилок.{card !== null ? ` По органайзеру сейчас ${money(card)}.` : ''} Дальше органайзер сам прибавляет пришедшее и вычитает траты и оплаченные платежи.</span>
          <input className="field amount" inputMode="decimal" value={check} aria-label="Сколько на карте" autoFocus onChange={(e) => setCheck(e.target.value)} />
          <div className="row"><button className="btn primary" type="button" onClick={setCard}>Сохранить</button><button className="btn ghost" type="button" onClick={() => setCheck(null)}>Отмена</button></div>
        </Sheet>
      )}
      {bonusEdit && <BonusSheet b={bonusEdit} onClose={() => setBonusEdit(null)} />}
      {payout && <PayoutSheet p={p} onClose={() => setPayout(false)} />}
      {income && <IncomeSheet key={income === 'new' ? 'new' : income.id ?? 'preset'} income={income === 'new' || !income.id ? null : income as Income} preset={income !== 'new' && !income.id ? income : undefined} onClose={() => setIncome(null)} />}
      {row && <RowSheet key={row === 'new' ? 'new' : row.id} p={p} row={row === 'new' ? null : row} onClose={() => setRow(null)} />}
      {spend && <SpendSheet key={spend === 'new' ? 'new' : spend.id} expense={spend === 'new' ? null : spend} onClose={() => setSpend(null)} />}
    </>
  );
}

/** Подтянуть следующие месяцы к текущему: разбивки, новые суммы и названия, перенос между авансом и зарплатой. */
function SyncSheet({ onClose }: { onClose: () => void }) {
  const store = useStore();
  const toast = useToast();
  const ym = periodOf(todayIso()).ym;
  const later = store.money_months.filter((m) => m.ym > ym);
  const list = syncPreview(monthOrNew(store, ym), later);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const flip = (id: string) => { const n = new Set(skip); if (n.has(id)) n.delete(id); else n.add(id); setSkip(n); };
  const KIND = { added: 'добавлю', removed: 'уберу', changed: 'поменяю' } as const;
  const apply = async () => {
    setBusy(true);
    await syncForward(store, ym, skip);
    toast('Следующие месяцы обновлены'); onClose();
  };
  return (
    <Sheet open onClose={onClose}>
      <h3>Как в текущем месяце — дальше</h3>
      <span className="mini">Постоянные платежи в следующих месяцах станут такими же, как в текущем ({ymTitle(ym).toLowerCase()}): названия, суммы, «с аванса / с зарплаты». Разовые (страховка списком), долги и уже оплаченное не трогаю. Сними галочку с того, что было только в этом месяце (например, СГК больше обычного).</span>
      {!list.length && <span className="msg">Всё уже совпадает, менять нечего.</span>}
      {list.map((c) => (
        <label key={c.kind + c.id + c.text} className="toggle-row">
          <input type="checkbox" className="check" checked={!skip.has(c.id)} onChange={() => flip(c.id)} />
          <span>{KIND[c.kind]}: <b>{c.text}</b><br /><small className="mini">{c.months} {plural(c.months, 'месяц', 'месяца', 'месяцев')}</small></span>
        </label>
      ))}
      <div className="row">
        {list.length > 0 && <button className="btn primary" type="button" disabled={busy} onClick={apply}>{busy ? 'Обновляю…' : 'Обновить следующие месяцы'}</button>}
        <button className="btn ghost" type="button" onClick={onClose}>{list.length ? 'Отмена' : 'Закрыть'}</button>
      </div>
    </Sheet>
  );
}

/** Лента выплат вперёд: сколько придёт, какие платежи с неё, сколько останется. */
function PlanTab() {
  const store = useStore();
  const { go } = useApp();
  const today = todayIso();
  const [back, setBack] = useState(0);
  const [ahead, setAhead] = useState(0);
  const [bulk, setBulk] = useState(false);
  const [sync, setSync] = useState(false);
  const [newBonus, setNewBonus] = useState(false);
  const [menu, setMenu] = useState(false);
  const bonuses = expectedIncomes(store);
  const [sheet, setSheet] = useState<{ p: Period; what: 'payout' | 'new' | PlanRow } | null>(null);
  const [income, setIncome] = useState<Partial<Income> | null>(null);
  const reserve = reserveState(store.money_months, store.incomes);
  // План начинается со следующей выплаты: текущая — во вкладке «Сейчас».
  let first = nextPeriod(periodOf(today));
  for (let i = 0; i < back; i++) first = prevPeriod(first);
  const periods: Period[] = [];
  for (let q = first, i = 0; i < 6 + back + ahead; q = nextPeriod(q), i++) periods.push(q);
  return (
    <>
      <button className="resv" type="button" onClick={() => go({ name: 'reserve' })}>
        <small>Резерв — отложено отдельно</small>
        <b>{money(reserve.balance)}</b>
        <small>отложить или взять на жизнь ›</small>
      </button>
      <button className="resv" type="button" onClick={() => go({ name: 'debts' })}>
        <small>Долги и кредиты</small>
        <b>{money((store.settings.debts || []).filter((d) => !d.closed).reduce((x, d) => x + d.balance, 0))}</b>
        <small>остаток, график погашения, платежи в план ›</small>
      </button>
      <button type="button" className="btn ghost" style={{ alignSelf: 'flex-start', paddingInline: 0 }} onClick={() => setBack(back + 1)}>‹ {back ? 'Ещё раньше' : 'Показать текущую и прошлые выплаты'}</button>
      <button type="button" className="resv" onClick={() => go({ name: 'payroll' })}>
        <small>Зарплата и отпуска</small>
        <b>{store.settings.payroll?.oklad ? `оклад ${money(store.settings.payroll.oklad)}` : 'не заполнено'}</b>
        <small>из чего считаются выплаты, график отпусков ›</small>
      </button>
      <button type="button" className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => setMenu(true)}>＋ Добавить в план…</button>
      {menu && (
        <Sheet open onClose={() => setMenu(false)}>
          <h3>Добавить в план</h3>
          <button type="button" className="sprow" onClick={() => { setMenu(false); setNewBonus(true); }}><span className="ic">🎁</span><span>Премия или другое поступление<small>придёт отдельно — распределить по платежам, долгам, резерву. Отпускные появляются сами из графика отпусков</small></span><span className="sm">›</span></button>
          <button type="button" className="sprow" onClick={() => { setMenu(false); setBulk(true); }}><span className="ic">≡</span><span>Платежи списком<small>много разовых платежей разом: «месяц; название; сумма»</small></span><span className="sm">›</span></button>
          <button type="button" className="sprow" onClick={() => { setMenu(false); setSync(true); }}><span className="ic">⇉</span><span>Как в текущем месяце — дальше<small>выровнять следующие месяцы по текущему</small></span><span className="sm">›</span></button>
          <span className="mini">Один платёж — «+ платёж» внутри нужной выплаты ниже.</span>
        </Sheet>
      )}
      {/* Премии — между выплатами, в свой день; давние полностью распределённые не показываем. */}
      {bonuses.filter((b) => b.date < bounds(periods[0]).start && (b.rows.some((r) => !r.paid) || !b.got)).map((b) => <BonusCard key={b.id} b={b} />)}
      {periods.map((q) => <div key={q.ym + q.key} style={{ display: 'contents' }}>
        <PlanCard q={q} onSheet={(what) => setSheet({ p: q, what })} />
        {bonuses.filter((b) => b.date >= bounds(q).start && b.date <= bounds(q).end).map((b) => <BonusCard key={b.id} b={b} />)}
      </div>)}
      <button type="button" className="btn ghost" style={{ alignSelf: 'flex-start', paddingInline: 0 }} onClick={() => setAhead(ahead + 6)}>Показать дальше ›</button>
      {bulk && <BulkSheet onClose={() => setBulk(false)} />}
      {sync && <SyncSheet onClose={() => setSync(false)} />}
      {newBonus && <BonusSheet b={null} onClose={() => setNewBonus(false)} />}
      {sheet?.what === 'payout' && <PayoutSheet p={sheet.p} onClose={() => setSheet(null)} />}
      {sheet && sheet.what !== 'payout' && <RowSheet key={sheet.what === 'new' ? 'new' : sheet.what.id} p={sheet.p} row={sheet.what === 'new' ? null : sheet.what} onClose={() => setSheet(null)} />}
      {income && <IncomeSheet key="preset" income={null} preset={income} onClose={() => setIncome(null)} />}
    </>
  );
}

/** Платежи списком: строка «месяц; название; сумма; примечание» — разовый платёж в выплате этого месяца. */
function BulkSheet({ onClose }: { onClose: () => void }) {
  const store = useStore();
  const toast = useToast();
  const cats = usePlanCats();
  const [text, setText] = useState('');
  const [key, setKey] = useState<PayKey>('zp');
  const [cat, setCat] = useState(cats.includes('Страхование') ? 'Страхование' : cats[0]);
  const [busy, setBusy] = useState(false);
  const { rows, errors } = parseBulk(text, key);
  const byMonth = new Map<string, typeof rows>();
  for (const r of rows) byMonth.set(r.payYm, [...(byMonth.get(r.payYm) || []), r]);
  const save = async () => {
    if (!rows.length || errors.length || busy) return;
    setBusy(true);
    try { await addBulkRows(store, key, cat, rows); toast(`Добавлено ${rows.length} ${plural(rows.length, 'платёж', 'платежа', 'платежей')}`); onClose(); }
    finally { setBusy(false); }
  };
  return (
    <Sheet open onClose={onClose}>
      <h3>Платежи списком</h3>
      <span className="mini">Каждая строка — один разовый платёж: <b>месяц; название; сумма; примечание</b>. Месяц — когда платишь: 12.2026 или «декабрь 2026». Примечание можно не писать.</span>
      <textarea className="field" rows={8} value={text} placeholder={'12.2026; Страховка Глория; 3000; закрыть взнос 25.12.2026\n01.2027; Страховка Виталити; 3357'} onChange={(e) => setText(e.target.value)} />
      <div className="row">
        <label className="lbl">С какой выплаты<select className="field" value={key} onChange={(e) => setKey(e.target.value as PayKey)}><option value="zp">Зарплата (13-го)</option><option value="avans">Аванс (28-го)</option></select></label>
        <label className="lbl">Категория<select className="field" value={cat} onChange={(e) => setCat(e.target.value)}>{cats.map((c) => <option key={c}>{c}</option>)}</select></label>
      </div>
      {errors.map((e) => <span key={e} className="err">{e}</span>)}
      {rows.length > 0 && (
        <div className="cats">
          <span className="lbl-t">Проверь: {rows.length} {plural(rows.length, 'платёж', 'платежа', 'платежей')} на {money(rows.reduce((a, r) => a + r.sum, 0))}</span>
          {[...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([ym, list]) => (
            <div key={ym} style={{ paddingBottom: 6 }}>
              <div className="kv"><b>{ymTitle(ym)} · {PAY[key].name.toLowerCase()}</b><b>{money(list.reduce((a, r) => a + r.sum, 0))}</b></div>
              {list.map((r, i) => <div key={i} className="kv mini"><span>{r.name}{r.note ? ` · ${r.note}` : ''}</span><span>{money(r.sum)}</span></div>)}
            </div>
          ))}
        </div>
      )}
      <div className="row"><button className="btn primary" type="button" disabled={!rows.length || errors.length > 0 || busy} onClick={save}>{busy ? 'Добавляю…' : 'Добавить в план'}</button><button className="btn ghost" type="button" onClick={onClose}>Отмена</button></div>
    </Sheet>
  );
}

function PlanCard({ q, onSheet }: { q: Period; onSheet: (what: 'payout' | 'new' | PlanRow) => void }) {
  const store = useStore();
  const today = todayIso();
  const s = summaryFor(store, q, today);
  const po = payoutFor(store, q);
  const isNow = samePeriod(q, periodOf(today)), past = s.end < today;
  const [open, setOpen] = useState(isNow);
  const unpaid = s.rows.filter((r) => !r.paid);
  return (
    <div className="block" style={past ? { opacity: 0.75 } : undefined}>
      <div className="bh">
        <h4>{PAY[q.key].name} {short(po.date)}{isNow ? ' · сейчас' : ''}</h4>
        <button type="button" onClick={() => onSheet('payout')} style={{ textDecoration: 'none', color: s.received ? 'var(--ok)' : 'var(--ink)', fontWeight: 600 }}>{s.received ? '' : '≈'}+{money(s.expected)}</button>
      </div>
      <button type="button" className="paidtoggle" style={{ marginTop: 0 }} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>Платежи{unpaid.length < s.rows.length ? ` · оплачено ${s.rows.length - unpaid.length} из ${s.rows.length}` : ` · ${s.rows.length}`}</span>
        <b>{money(s.planned)}{s.fromReserve ? ` + из резерва ${money(s.fromReserve)}` : ''} {open ? '▴' : '▾'}</b>
      </button>
      {open && <>
        {s.rows.map((r) => <PayRow key={r.id} r={r} p={q} onEdit={() => onSheet(r)} />)}
        <button className="btn ghost" type="button" style={{ alignSelf: 'flex-start', paddingInline: 0 }} onClick={() => onSheet('new')}>+ платёж</button>
      </>}
      <div className="kv" style={{ paddingTop: 6 }}>
        <span>{past ? 'Осталось' : s.free < 0 ? 'Не хватает' : 'Останется на жизнь'}</span>
        <b style={s.free < 0 ? { color: 'var(--danger)' } : { color: 'var(--ok)' }}>{s.free < 0 ? money(-s.free) : money(s.free)}</b>
      </div>
    </div>
  );
}

function PayRow({ r, p, onEdit }: { r: PlanRow; p: Period; onEdit: () => void }) {
  const store = useStore();
  const toast = useToast();
  const tick = async () => {
    if (r.paid) { await unpayRow(store, p, r); return; }
    await payRow(store, p, r);
    toast(`${r.name}: оплачено, в расходах ${money(r.sum)}`);
  };
  return (
    <div className={'payrow' + (r.paid ? ' on' : '') + (r.reserve && r.paid ? ' res' : '')}>
      <button type="button" className="cb" aria-label={(r.paid ? 'Снять оплату: ' : 'Оплачено: ') + r.name} onClick={tick}>{r.paid ? CHECK : null}</button>
      <button type="button" className="nm" onClick={onEdit}>{r.name}{r.note && <small style={{ fontStyle: 'italic' }}>{r.note}</small>}<small>{r.cat}{r.reserve && r.paid ? <span className="tagr"> · из резерва</span> : null}{r.paid && r.paid_on ? ` · ${short(r.paid_on)}` : ''}{r.once ? ' · разовый' : ''}</small></button>
      <span className="sm">{money(rowCost(r))}</span>
    </div>
  );
}

/** Выплата пришла: подтвердить или поправить сумму. */
export function PayoutSheet({ p, onClose }: { p: Period; onClose: () => void }) {
  const store = useStore();
  const toast = useToast();
  const s = summaryFor(store, p);
  const po = payoutFor(store, p);
  const [sum, setSum] = useState(String(Math.round(s.expected) || ''));
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<void>, msg: string) => { setBusy(true); await f(); setBusy(false); toast(msg); onClose(); };
  return (
    <Sheet open onClose={onClose}>
      <h3>{PAY[p.key].name} {dayLabel(po.date)}</h3>
      {po.forecast ? (
        <div className="card" style={{ background: 'var(--field)', gap: 4, padding: 12 }}>
          <span className="lbl-t">Расчёт по окладу и графику{p.key === 'zp' ? ' — за месяц, минус аванс' : ' — за 1–15 число'}</span>
          {po.forecast.lines.map(([k, v], i) => <div key={i} className="kv mini"><span>{k}</span><span>{v < 0 ? '−' : ''}{money(Math.abs(v))}</span></div>)}
          <div className="kv"><b>Ожидается</b><b>{money(po.forecast.amount)}</b></div>
          {po.source === 'fixed' && <span className="mini">Сейчас стоит введённая тобой сумма {money(s.expected)}.</span>}
        </div>
      ) : <span className="mini">Чтобы сумма считалась сама, заполни оклад в Настройках → «Зарплата и отпуска».</span>}
      <span className="mini">Пришло не столько — впиши, сколько на самом деле. Это попадёт в доходы{p.key === 'avans' ? ', а зарплата пересчитается от фактического аванса' : ''}.</span>
      <input className="field amount" type="number" inputMode="numeric" value={sum} aria-label="Сумма" onChange={(e) => setSum(e.target.value)} />
      <div className="row">
        <button className="btn primary" type="button" disabled={busy || !(Number(sum) > 0)} onClick={() => run(() => confirmPayout(store, p, Number(sum)), `${PAY[p.key].name} ${money(Number(sum))} — в доходах`)}>{s.received ? 'Сохранить сумму' : 'Пришло'}</button>
        {!s.received && <button className="btn" type="button" disabled={busy || !(Number(sum) > 0)} onClick={() => run(() => setExpected(store, p, Number(sum)), 'Ожидаемая сумма сохранена')}>Ещё не пришло, просто сумма</button>}
        {!s.received && po.source === 'fixed' && po.forecast && <button className="btn ghost" type="button" disabled={busy} onClick={() => run(() => resetExpected(store, p), 'Снова по расчёту')}>Вернуть расчёт</button>}
        {s.received && <button className="btn ghost danger" type="button" disabled={busy} onClick={() => run(() => unconfirmPayout(store, p), 'Отметка снята')}>Не пришло</button>}
      </div>
    </Sheet>
  );
}

export function IncomeSheet({ income, preset, onClose }: { income: Income | null; preset?: Partial<Income>; onClose: () => void }) {
  const store = useStore();
  const toast = useToast();
  const base = income ?? preset;
  const [what, setWhat] = useState(base?.what || '');
  const [sum, setSum] = useState(base?.amount ? String(base.amount) : '');
  const [source, setSource] = useState(base?.source || 'Премия');
  const [date, setDate] = useState(base?.got_on && base.got_on <= todayIso() ? base.got_on : todayIso());
  const [target, setTarget] = useState<Income['target']>(base?.target || 'live');
  const [wish, setWish] = useState(income?.wish_id || '');
  const [part, setPart] = useState('');   // сколько из суммы в резерв; пусто — всё
  const wishes = store.wishes.filter((x) => x.status !== 'done');
  const toReserve = target === 'reserve' ? Math.min(Number(sum) || 0, part === '' ? Number(sum) || 0 : Number(part) || 0) : 0;
  const save = async () => {
    const amount = Number(sum); if (!(amount > 0)) return;
    if (income) await deleteIncome(store, income);
    const name = what.trim() || source;
    if (target === 'reserve') {
      const rest = amount - toReserve;
      if (toReserve > 0) await addIncome(store, { what: name, amount: toReserve, source, got_on: date, target: 'reserve' });
      if (rest > 0) await addIncome(store, { what: name, amount: rest, source, got_on: date, target: 'live' });
      onClose();
      if (toReserve > 0) toast(rest > 0 ? `${money(toReserve)} в резерв, ${money(rest)} на жизнь` : `${money(toReserve)} — в резерве`);
      else toast(`+${money(rest)} на жизнь`);
      return;
    }
    await addIncome(store, { what: name, amount, source, got_on: date, target, wish_id: target === 'wish' ? wish || null : null });
    onClose();
    toast(`+${money(amount)} в доходах`);
  };
  return (
    <Sheet open onClose={onClose}>
      <h3>{income ? 'Доход' : 'Новый доход'}</h3>
      <input className="field amount" type="number" inputMode="numeric" placeholder="0 ₽" value={sum} aria-label="Сумма" onChange={(e) => setSum(e.target.value)} />
      <div className="chips">{INCOME_SOURCES.map((x) => <button key={x} type="button" className="chip" aria-pressed={source === x} onClick={() => { setSource(x); if (x === 'Отпускные') setTarget('reserve'); }}>{x}</button>)}</div>
      <div className="row">
        <label className="lbl">Что<input className="field" value={what} placeholder={source} onChange={(e) => setWhat(e.target.value)} /></label>
        <label className="lbl">Когда<input className="field" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
      </div>
      <span className="lbl-t">Куда направить</span>
      <div className="target" role="group" aria-label="Куда направить">
        <button type="button" aria-pressed={target === 'live'} onClick={() => setTarget('live')}>На карту, на жизнь<small>прибавится к балансу на карте</small></button>
        <button type="button" aria-pressed={target === 'reserve'} onClick={() => setTarget('reserve')}>В резерв<small>отложить отдельно — возьмёшь, когда решишь</small></button>
        {wishes.length > 0 && <button type="button" aria-pressed={target === 'wish'} onClick={() => setTarget('wish')}>В копилку желания<small>сумма прибавится к накопленному</small></button>}
      </div>
      {target === 'reserve' && Number(sum) > 0 && (
        <label className="lbl" style={{ flex: 'none' }}>Сколько из них в резерв, ₽
          <input className="field" type="number" inputMode="numeric" value={part} placeholder={`всё — ${money(Number(sum))}`} onChange={(e) => setPart(e.target.value)} />
          <small className="mini">{Number(sum) - toReserve > 0 ? `${money(toReserve)} в резерв, ${money(Number(sum) - toReserve)} — на жизнь сейчас` : 'вся сумма уйдёт в резерв'}</small>
        </label>
      )}
      {target === 'wish' && <select className="field" value={wish} aria-label="Желание" onChange={(e) => setWish(e.target.value)}><option value="">выбери желание</option>{wishes.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</select>}
      <div className="row">
        <button className="btn primary" type="button" disabled={!(Number(sum) > 0) || (target === 'wish' && !wish)} onClick={save}>Сохранить</button>
        <span style={{ flex: 1 }} />
        {income && <button className="btn ghost danger" type="button" onClick={async () => { await deleteIncome(store, income); onClose(); }}>Удалить</button>}
      </div>
    </Sheet>
  );
}

export function RowSheet({ p, row, onClose, note }: { p: Period; row: PlanRow | null; onClose: () => void; note?: string }) {
  const store = useStore();
  const cats = usePlanCats();
  const [name, setName] = useState(row?.name || '');
  const [sum, setSum] = useState(row ? String(row.sum) : '');
  const [paidSum, setPaidSum] = useState(row?.paid ? String(row.paid_sum ?? row.sum) : '');
  const [cat, setCat] = useState(row?.cat || cats[0]);
  const [once, setOnce] = useState(!!row?.once);
  const [memo, setMemo] = useState(row?.note || '');
  const [forward, setForward] = useState(!row?.once);
  const [busy, setBusy] = useState(false);
  const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'));
  const ok = !!name.trim() && num(sum) > 0;
  // Кнопки «с какой выплаты»: у кредита — выплаты до его срока; у остальных — прошлая, эта и следующая.
  const debt = row?.debt ? (store.settings.debts || []).find((d) => d.id === row.debt) : undefined;
  // Список «с какой выплаты платить»: у кредита — выплаты до его срока (так будет каждый месяц);
  // у остальных — две выплаты назад, шесть вперёд и премии с отпускными между ними.
  const payDayOf = (q: Period) => payDay(bounds(q).start, store.settings.payroll ?? DEFAULT_PAYROLL);
  type Choice = { value: string; date: string; label: string; go: () => Promise<void> };
  const choices: Choice[] = [];
  if (row && debt) {
    const payYm = payYmOfDebt(debt, p);
    for (const o of payoutOptions(payYm, debt.dueDay, (n) => payDay(n, store.settings.payroll ?? DEFAULT_PAYROLL)))
      choices.push({ value: samePeriod(o, p) ? 'cur' : 'l' + o.lead, date: o.date, label: `${PAY[o.key].name} · ${absDate(o.date)}${o.lead === 0 ? ' (ближайшая до срока)' : ''} — ${payoutHint(store, o)}`, go: () => saveDebt(store, { ...debt, key: o.key, lead: o.lead }) });
    // Премии и отпускные, которые приходят до срока этого платежа (и не раньше месяца назад) — только этот платёж.
    const last = new Date(Number(payYm.slice(0, 4)), Number(payYm.slice(5, 7)), 0).getDate();
    const dueDate = `${payYm}-${String(Math.min(debt.dueDay ?? last, last)).padStart(2, '0')}`;
    const from = iso(addDays(parseIso(todayIso()), -31));
    for (const b of expectedIncomes(store).filter((x) => x.date <= dueDate && x.date >= from))
      choices.push({ value: 'b' + b.id, date: b.date, label: `${isVacation(b) ? '🏖' : '🎁'} ${b.name} · ${absDate(b.date)} — ${bonusHint(b)} (только этот платёж)`, go: () => moveDebtRowToBonus(store, p, row, b, payYm) });
    choices.sort((a, b) => a.date.localeCompare(b.date));
  } else if (row) {
    // От прошлой выплаты (не позже текущей, даже если платёж стоит далеко впереди) до шести выплат после этой.
    const back = prevPeriod(prevPeriod(p)), now = prevPeriod(periodOf(todayIso()));
    let q = bounds(now).start < bounds(back).start ? now : back;
    let end = p; for (let i = 0; i < 6; i++) end = nextPeriod(end);
    const periods: Period[] = [];
    for (let i = 0; i < 30 && bounds(q).start <= bounds(end).start; i++) { periods.push(q); q = nextPeriod(q); }
    for (const x of periods) choices.push({ value: samePeriod(x, p) ? 'cur' : `p${x.ym}${x.key}`, date: payDayOf(x), label: `${PAY[x.key].name} · ${absDate(payDayOf(x))} — ${payoutHint(store, x)}`, go: () => moveRowTo(store, p, row, x, forward && !once) });
    // Премии и отпускные — в этом промежутке, а пришедшие за последний месяц — всегда.
    const from = bounds(periods[0]).start, to = bounds(periods[periods.length - 1]).end, recent = iso(addDays(parseIso(todayIso()), -31));
    for (const b of expectedIncomes(store).filter((b) => (b.date >= from || b.date >= recent) && b.date <= to))
      choices.push({ value: 'b' + b.id, date: b.date, label: `${isVacation(b) ? '🏖' : '🎁'} ${b.name} · ${absDate(b.date)} — ${bonusHint(b)}`, go: () => moveRowToBonus(store, p, row, b) });
    choices.sort((a, b) => a.date.localeCompare(b.date));
  }
  const choose = async (v: string) => {
    const c = choices.find((x) => x.value === v);
    if (!c || v === 'cur') return;
    await c.go();
    onClose();
  };
  const save = async () => {
    if (!ok || busy) return;
    setBusy(true);
    const next: PlanRow = { ...(row || { id: crypto.randomUUID(), paid: false }), name: name.trim(), sum: num(sum), cat, once };
    if (memo.trim()) next.note = memo.trim(); else delete next.note;
    if (!next.paid) delete next.reserve;
    if (next.paid) next.paid_sum = num(paidSum) || next.sum;
    // Платёж по долгу: сумма меняется только в этом месяце, и график долга её учитывает.
    if (row?.debt) { await saveRow(store, p, next); if (next.sum !== row.sum) await setDebtAmount(store, row.debt, debt ? payYmOfDebt(debt, p) : p.ym, next.sum); }
    else if (forward && !once) await saveRowForward(store, p, next, !row); else await saveRow(store, p, next);
    onClose();
  };
  return (
    <Sheet open onClose={onClose}>
      <h3>{row ? row.name : `Новый платёж с выплаты «${PAY[p.key].name}»`}</h3>
      <div className="row">
        <label className="lbl" style={{ flex: '2 1 160px' }}>Название<input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="ТСЖ" /></label>
        <label className="lbl">По плану, ₽<input className="field" inputMode="decimal" value={sum} onChange={(e) => setSum(e.target.value)} /></label>
        {row?.paid && <label className="lbl">Оплачено, ₽<input className="field" inputMode="decimal" value={paidSum} onChange={(e) => setPaidSum(e.target.value)} /></label>}
      </div>
      <label className="lbl" style={{ flex: 'none' }}>Категория<select className="field" value={cat} onChange={(e) => setCat(e.target.value)}>{cats.map((c) => <option key={c}>{c}</option>)}</select></label>
      <label className="lbl" style={{ flex: 'none' }}>Примечание<input className="field" value={memo} placeholder="Например: закрыть взнос 25.12" onChange={(e) => setMemo(e.target.value)} /></label>
      <label className="toggle-row"><input type="checkbox" className="check" checked={once} onChange={(e) => setOnce(e.target.checked)} /><span>Разовый<br /><small className="mini">в следующий месяц не переносится</small></span></label>
      {row?.debt && <span className="mini">Платёж по долгу: сумма поменяется только в этом месяце, график долга пересчитается.</span>}
      {!once && !row?.debt && <label className="toggle-row"><input type="checkbox" className="check" checked={forward} onChange={(e) => setForward(e.target.checked)} /><span>И в следующих месяцах<br /><small className="mini">{note || 'постоянный платёж: новая сумма, название и «с аванса / с зарплаты» — дальше тоже'}</small></span></label>}
      {row && !row.paid && <>
        <label className="lbl" style={{ flex: 'none' }}>С какой выплаты платить{debt?.dueDay ? ` (срок — до ${debt.dueDay}-го)` : ''}
          <select className="field" value="cur" onChange={(e) => choose(e.target.value)}>
            {choices.map((c) => <option key={c.value} value={c.value}>{c.value === 'cur' ? '✓ ' : ''}{c.label}</option>)}
          </select>
        </label>
        <span className="mini">{debt ? 'Аванс или зарплата — поменяется для всех платежей этого кредита. Премия или отпускные — только этот платёж: он уйдёт строкой в их карточку, остаток кредита уменьшится, когда отметишь его там.' : !once && forward ? 'Соседняя выплата того же месяца — и в следующих месяцах; другая выплата, премия или отпускные — только этот раз.' : 'Только этот раз.'}</span>
      </>}
      <div className="row">
        <button className="btn primary" type="button" disabled={!ok || busy} onClick={save}>{busy ? 'Сохраняю…' : 'Сохранить'}</button>
        <span style={{ flex: 1 }} />
        {/* Одна кнопка: с галочкой «И в следующих месяцах» — удалить совсем, без неё — только в этот раз. */}
        {row && <button className="btn ghost danger" type="button" onClick={async () => { await deleteRow(store, p, row, forward && !once && !row.debt); onClose(); }}>{once || row.debt ? 'Удалить' : forward ? 'Удалить совсем' : 'Убрать только в этот раз'}</button>}
      </div>
    </Sheet>
  );
}

/** Трата в два касания: категория, сумма с клавиатуры. */
function SpendSheet({ expense, onClose }: { expense: Expense | null; onClose: () => void }) {
  const store = useStore();
  const toast = useToast();
  const allCats = useSpendCats();
  // Плитками — 8 категорий, которыми пользуешься чаще всего; остальные в списке.
  const used: Record<string, number> = {};
  for (const e of store.expenses) if (e.kind === 'spend') used[e.category] = (used[e.category] || 0) + 1;
  const top = [...allCats].sort((a, b) => (used[b] || 0) - (used[a] || 0) || allCats.indexOf(a) - allCats.indexOf(b)).slice(0, 8);
  const cats = allCats;
  const [amount, setAmount] = useState(expense ? String(expense.amount) : '');
  const [cat, setCat] = useState(expense?.category || cats[0]);
  const [what, setWhat] = useState(expense?.what || '');
  const [date, setDate] = useState(expense?.spent_on || todayIso());
  const [wb, setWb] = useState(!!expense?.wb);
  // При правке первая цифра заменяет старую сумму, а не дописывается к ней.
  const [fresh, setFresh] = useState(!!expense);
  const key = (k: string) => { const f = fresh; setFresh(false); setAmount((a) => (k === '⌫' ? (f ? '' : a.slice(0, -1)) : f ? k : a.length < 7 ? (a === '0' ? k : a + k) : a)); };
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const n = Number(amount); if (!(n > 0) || busy) return;
    setBusy(true);
    const row = { what: what.trim() || cat, amount: n, category: cat, spent_on: date, wb };
    if (expense) await store.update('expenses', { id: expense.id }, row);
    else await store.insert('expenses', { ...row, kind: 'spend' });
    toast(`${cat}: ${money(n)}`); onClose();
  };
  return (
    <Sheet open onClose={onClose}>
      <div className="amount">{amount ? money(Number(amount)) : <span style={{ color: 'var(--muted)' }}>0 ₽</span>}</div>
      <div className="catgrid">{top.map((c) => <button key={c} type="button" aria-pressed={c === cat} onClick={() => setCat(c)}><span>{abbr(c)}</span>{c}</button>)}</div>
      <select className="field" aria-label="Все категории" value={top.includes(cat) ? '' : cat} onChange={async (e) => {
        const v = e.target.value;
        if (v === '+') { const n = prompt('Новая категория')?.trim(); if (!n) return; await store.saveSettings({ spendCats: [...allCats, n] }); setCat(n); return; }
        if (v) setCat(v);
      }}>
        <option value="">{top.includes(cat) ? 'Другая категория…' : cat}</option>
        {allCats.filter((c) => !top.includes(c)).map((c) => <option key={c} value={c}>{c}</option>)}
        <option value="+">＋ Своя категория</option>
      </select>
      <div className="row">
        <input className="field" style={{ flex: '2 1 140px' }} value={what} placeholder="Что (можно не писать)" aria-label="Что" onChange={(e) => setWhat(e.target.value)} />
        <input className="field" style={{ flex: '1 1 120px' }} type="date" value={date} aria-label="Дата" onChange={(e) => setDate(e.target.value)} />
        <label className="row mini" style={{ gap: 6 }}><input type="checkbox" checked={wb} onChange={(e) => setWb(e.target.checked)} />ВБ</label>
      </div>
      <div className="keys">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0'].map((k) => <button key={k} type="button" onClick={() => key(k)}>{k}</button>)}
        <button type="button" className="ok" disabled={!(Number(amount) > 0) || busy} onClick={save}>Готово</button>
      </div>
      {expense && <button className="btn ghost danger" type="button" onClick={async () => {
        await deleteExpense(store, expense); onClose();
        const per = periodOf(expense.spent_on), cur = periodOf(todayIso());
        toast(samePeriod(per, cur) ? `Удалено — ${money(expense.amount)} снова свободны` : `Удалено — ${money(expense.amount)} вернулись в период «${PAY[per.key].name} ${short(bounds(per).start)}», трата была ${short(expense.spent_on)}`);
      }}>Удалить трату</button>}
    </Sheet>
  );
}

/** Резерв — отдельная копилка: отпускные и то, что отложила сама. Что с неё оплачивать, решаешь сама: «взять на жизнь». */
export function Reserve() {
  const store = useStore();
  const { go } = useApp();
  const toast = useToast();
  const r = reserveState(store.money_months, store.incomes);
  const moves = store.incomes.filter((i) => i.target === 'reserve').sort((a, b) => (b.got_on + b.created_at).localeCompare(a.got_on + a.created_at));
  const [edit, setEdit] = useState<Income | null>(null);
  const [act, setAct] = useState<{ dir: 'in' | 'out'; sum: string; what: string } | null>(null);
  const run = async () => {
    if (!act) return;
    const n = Number(act.sum) || 0;
    if (!(n > 0)) return;
    if (act.dir === 'out') { await reserveOut(store, n, act.what.trim() || 'Из резерва'); toast(`${money(n)} из резерва — прибавились к балансу на карте`); }
    else { await reserveIn(store, n, act.what.trim() || 'Отложено из текущих'); toast(`${money(n)} отложено в резерв`); }
    setAct(null);
  };
  return (
    <>
      <Hero color="purple" title="Резерв" onBack={() => go({ name: 'money' })}>
        <div className="big-num" style={{ color: 'var(--d-purple)' }}>{money(r.balance)}</div>
        <span className="mini" style={{ color: 'var(--d-purple)' }}>отложено отдельно от денег на жизнь</span>
      </Hero>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn primary" type="button" style={{ flex: 1 }} disabled={r.balance <= 0} onClick={() => setAct({ dir: 'out', sum: '', what: '' })}>Взять на жизнь</button>
        <button className="btn" type="button" style={{ flex: 1 }} onClick={() => setAct({ dir: 'in', sum: '', what: '' })}>Отложить</button>
      </div>
      <span className="mini">Отпускные и подработку можно сразу отправить сюда при добавлении дохода («В резерв»). Понадобились деньги — «Взять на жизнь»: сумма прибавится к текущей выплате, а в подписи можно написать, на что.</span>
      <div className="block">
        <div className="bh"><h4>Движение</h4></div>
        {moves.map((i) => {
          const transfer = i.source === TRANSFER, amt = Number(i.amount);
          return (
            <button key={i.id} type="button" className="sprow inc" onClick={() => (transfer ? undefined : setEdit(i))} style={transfer ? { cursor: 'default' } : undefined}>
              <span className="ic">{amt < 0 ? '−' : '+'}</span>
              <span>{i.what}<small>{short(i.got_on)}{transfer ? '' : ` · ${i.source} · нажми, чтобы поправить`}</small></span>
              <span className="sm" style={amt < 0 ? { color: 'var(--ink)' } : undefined}>{amt < 0 ? '−' : '+'}{money(Math.abs(amt))}</span>
              {transfer && <span role="button" tabIndex={0} className="mini" style={{ textDecoration: 'underline', marginLeft: 8 }} onClick={async (e) => { e.stopPropagation(); await undoTransfer(store, i); toast('Перевод отменён'); }}>отменить</span>}
            </button>
          );
        })}
        {r.paidFrom > 0 && <div className="kv mini"><span>Раньше оплачено из резерва (платежи)</span><span>−{money(r.paidFrom)}</span></div>}
        {!moves.length && <div className="mini">Пока пусто.</div>}
      </div>
      {edit && <IncomeSheet key={edit.id} income={edit} onClose={() => setEdit(null)} />}
      {act && (
        <Sheet open onClose={() => setAct(null)}>
          <h3>{act.dir === 'out' ? 'Взять из резерва на жизнь' : 'Отложить в резерв'}</h3>
          <span className="mini">{act.dir === 'out' ? `Прибавится к деньгам текущей выплаты. В резерве ${money(r.balance)}.` : 'Уйдёт из денег текущей выплаты в резерв.'}</span>
          <input className="field amount" type="number" inputMode="numeric" placeholder="0 ₽" value={act.sum} aria-label="Сумма" onChange={(e) => setAct({ ...act, sum: e.target.value })} />
          <input className="field" value={act.what} placeholder={act.dir === 'out' ? 'На что (можно не писать): ЖКХ, косметолог…' : 'Зачем (можно не писать)'} aria-label="Подпись" onChange={(e) => setAct({ ...act, what: e.target.value })} />
          <div className="row"><button className="btn primary" type="button" disabled={!(Number(act.sum) > 0)} onClick={run}>{act.dir === 'out' ? 'Взять' : 'Отложить'}</button></div>
        </Sheet>
      )}
    </>
  );
}

/** Итоги по месяцам: доходы по источникам, платежи, траты и накопления по категориям, сравнение с прошлым месяцем. */
export function Stats({ embedded = false }: { embedded?: boolean }) {
  const store = useStore();
  const { go } = useApp();
  const thisYm = todayIso().slice(0, 7);
  const [ym, setYm] = useState(thisYm);
  const [range, setRange] = useState<1 | 3 | 12>(1);
  const [open, setOpen] = useState<string | null>(null);
  const months = Array.from({ length: range }, (_, i) => ymShift(ym, -i));
  const inM = (d: string, list = months) => list.includes(d.slice(0, 7));
  const isSaving = (e: Expense) => e.kind === 'saving' || SAVING_CATS.includes(e.category);
  const ex = store.expenses.filter((e) => inM(e.spent_on));
  const inc = store.incomes.filter((i) => inM(i.got_on) && i.source !== TRANSFER && i.source !== ADJUST); // переводы и сверки — не доход
  const group = <T,>(list: T[], key: (x: T) => string, val: (x: T) => number) => {
    const g: Record<string, number> = {};
    for (const x of list) g[key(x)] = (g[key(x)] || 0) + val(x);
    return Object.entries(g).sort((a, b) => b[1] - a[1]);
  };
  const sumOf = (l: [string, number][]) => l.reduce((a, x) => a + x[1], 0);
  const incBy = group(inc, (i) => i.source, (i) => Number(i.amount));
  const payBy = group(ex.filter((e) => e.kind === 'payment' && !isSaving(e)), (e) => e.category, (e) => Number(e.amount));
  const spBy = group(ex.filter((e) => e.kind === 'spend' && !isSaving(e)), (e) => e.category, (e) => Number(e.amount));
  const svBy = group(ex.filter(isSaving), (e) => e.category, (e) => Number(e.amount));
  const prevMonths = months.map((m) => ymShift(m, -range));
  // Платежи и траты — в одном списке по категориям: «Страхование» и плановым платежом, и разовой тратой — одна строка.
  const isOut = (e: Expense) => (e.kind === 'payment' || e.kind === 'spend') && !isSaving(e) && e.category !== ADJUST;
  const outBy = group(ex.filter(isOut), (e) => e.category, (e) => Number(e.amount));
  const prevOut = Object.fromEntries(group(store.expenses.filter((e) => isOut(e) && inM(e.spent_on, prevMonths)), (e) => e.category, (e) => Number(e.amount)));
  const totalIn = sumOf(incBy), totalOut = sumOf(payBy) + sumOf(spBy), totalSv = sumOf(svBy);
  // Столбики за 12 месяцев: платежи, траты, накопления.
  const bars = Array.from({ length: 12 }, (_, i) => ymShift(thisYm, i - 11)).map((m) => {
    const l = store.expenses.filter((e) => e.spent_on.slice(0, 7) === m);
    return { m, pay: l.filter((e) => e.kind === 'payment' && !isSaving(e)).reduce((a, e) => a + Number(e.amount), 0), sp: l.filter((e) => e.kind === 'spend' && !isSaving(e)).reduce((a, e) => a + Number(e.amount), 0), sv: l.filter(isSaving).reduce((a, e) => a + Number(e.amount), 0) };
  });
  const max = Math.max(1, ...bars.map((b) => b.pay + b.sp + b.sv));
  const label = range === 1 ? ymTitle(ym) : range === 3 ? `${MON_N[Number(months[2].slice(5)) - 1]} — ${MON_N[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}` : `12 месяцев до ${MON_N[Number(ym.slice(5)) - 1].toLowerCase()} ${ym.slice(0, 4)}`;
  const Cats = ({ title, list, color, cmp }: { title: string; list: [string, number][]; color: string; cmp?: Record<string, number> }) => list.length ? (
    <div className="block">
      <div className="bh"><h4>{title}</h4><span>{money(sumOf(list))}</span></div>
      <div className="cats">{list.map(([c, v]) => {
        const was = cmp?.[c] ?? 0, diff = v - was;
        const items = ex.filter((e) => e.category === c && (title === 'Инвестиции и накопления' ? isSaving(e) : isOut(e))).sort((a, b) => b.spent_on.localeCompare(a.spent_on));
        return (
          <div key={c}>
            <button type="button" className="catline" style={{ ['--cbar' as string]: color }} aria-expanded={open === title + c} onClick={() => setOpen(open === title + c ? null : title + c)}>
              <span>{c}{cmp && was > 0 && Math.abs(diff) >= 500 ? <span className={'cmp ' + (diff > 0 ? 'up' : 'down')}> {diff > 0 ? '▲' : '▼'} {money(Math.abs(diff))}</span> : null}</span>
              <span>{money(v)}</span><div className="bar"><i style={{ width: `${(v / list[0][1]) * 100}%` }} /></div>
            </button>
            {open === title + c && items.slice(0, 30).map((e) => <div key={e.id} className="kv mini" style={{ padding: '3px 0 3px 8px' }}><span>{short(e.spent_on)} · {e.what}{e.kind === 'payment' ? ' · платёж' : ''}</span><span>{money(e.amount)}</span></div>)}
          </div>
        );
      })}</div>
    </div>
  ) : null;
  return (
    <>
      {embedded
        ? <div className="filters" role="group" aria-label="Срок">{([[1, 'Месяц'], [3, '3 месяца'], [12, 'Год']] as const).map(([n, l]) => <button key={n} type="button" aria-pressed={range === n} onClick={() => setRange(n)}>{l}</button>)}</div>
        : <Hero color="green" title="Итоги" onBack={() => go({ name: 'money' })}>
          <div className="seg seg3" role="tablist">
            {([[1, 'Месяц'], [3, '3 месяца'], [12, 'Год']] as const).map(([n, l]) => <button key={n} type="button" role="tab" aria-selected={range === n} onClick={() => setRange(n)}>{l}</button>)}
          </div>
        </Hero>}
      <div className="block">
        <div className="bh"><h4>{label}</h4><span>траты · платежи · накопления</span></div>
        <div className="mbars">
          {bars.map((b) => (
            <button key={b.m} type="button" aria-pressed={months.includes(b.m)} onClick={() => setYm(b.m)} title={`${ymTitle(b.m)}: ${money(b.pay + b.sp + b.sv)}`}>
              <span className="st" style={{ height: `${((b.pay + b.sp + b.sv) / max) * 100}%` }}>
                <i style={{ flex: b.pay, background: 'var(--d-blue)' }} /><i style={{ flex: b.sp, background: 'var(--d-orange)' }} /><i style={{ flex: b.sv, background: 'var(--d-purple)' }} />
              </span>
              {MON_SHORT[Number(b.m.slice(5)) - 1]}
            </button>
          ))}
        </div>
      </div>
      <div className="wallet">
        <div className="kv"><span>Доходы</span><b style={{ color: 'var(--ok)' }}>+{money(totalIn)}</b></div>
        <div className="kv"><span>Платежи и траты</span><b>−{money(totalOut)}</b></div>
        <div className="kv"><span>Инвестиции и накопления</span><b>{money(totalSv)}</b></div>
        <div className="kv"><span>Осталось</span><b style={totalIn - totalOut - totalSv < 0 ? { color: 'var(--danger)' } : undefined}>{money(totalIn - totalOut - totalSv)}</b></div>
      </div>
      {incBy.length > 0 && <div className="block"><div className="bh"><h4>Доходы по источникам</h4><span>{money(totalIn)}</span></div><div className="cats">{incBy.map(([c, v]) => <div key={c} className="catline" style={{ ['--cbar' as string]: 'var(--ok)' }}><span>{c}</span><span>{money(v)}</span><div className="bar"><i style={{ width: `${(v / incBy[0][1]) * 100}%` }} /></div></div>)}</div></div>}
      <Cats title="Расходы по категориям" list={outBy} color="var(--d-orange)" cmp={prevOut} />
      {outBy.length > 0 && <span className="mini">Здесь и платежи, и траты. Платежи — {money(sumOf(payBy))}, траты — {money(sumOf(spBy))}. Нажми на категорию, чтобы увидеть, из чего она сложилась.</span>}
      <Cats title="Инвестиции и накопления" list={svBy} color="var(--d-purple)" />
      {!ex.length && !inc.length && <div className="empty">За этот срок записей нет.</div>}
      {outBy.length > 0 && range === 1 && <span className="mini">▲▼ — разница с прошлым месяцем, если больше 500 ₽.</span>}
    </>
  );
}

/** Настройки → «Постоянные платежи»: правка суммы и названия сразу на все месяцы, начиная со следующего. */
