export type Color = 'blue' | 'navy' | 'red' | 'green' | 'teal' | 'orange' | 'brown' | 'purple' | 'pink' | 'gray';
export const COLORS: Color[] = ['blue', 'red', 'purple', 'green', 'orange', 'teal', 'brown', 'navy', 'pink', 'gray'];

export type Area = { id: string; name: string; color: Color; keywords: string[]; sort: number };
export type ProjectStatus = 'idea' | 'active' | 'wait' | 'done';
export type Project = { id: string; area_id: string | null; name: string; goal: string | null; due_date: string | null; done: boolean; keywords: string[]; sort: number; status?: ProjectStatus; note?: string | null; status_at?: string };
export const PROJECT_STATUS: Record<ProjectStatus, { name: string; color: Color }> = {
  idea: { name: 'Идея', color: 'purple' }, active: { name: 'В работе', color: 'blue' }, wait: { name: 'Жду / пауза', color: 'orange' }, done: { name: 'Готово', color: 'green' },
};
export const statusOf = (p: Project): ProjectStatus => p.status ?? (p.done ? 'done' : 'active');
export type FileRef = { path: string; name: string; type: string };
export type Item = {
  id: string; kind: 'task' | 'note'; title: string; body: string | null; area_id: string | null; project_id: string | null;
  due_date: string | null; due_time: string | null; done: boolean; done_at: string | null; files: FileRef[]; gcal_event_id: string | null; created_at: string;
};
export type EventLink = { event_id: string; area_id: string | null; project_id: string | null; mark: 'went' | 'missed' | null };
export type Person = { id: string; name: string; email: string | null; color: Color; sort: number };
/** Строка плана платежей. reserve — оплачивается из резерва (отпускных и т.п.), а не из этой выплаты. once — разовый, в следующий период не переносится. */
export type PlanRow = { id: string; name: string; sum: number; cat: string; paid: boolean; paid_sum?: number; paid_on?: string; reserve?: boolean; once?: boolean; debt?: string; payoff?: boolean; debt_principal?: number; note?: string };
/** income.fixed — сумму выплаты ввели руками; иначе она считается по зарплатным настройкам. */
export type MoneyMonth = { ym: string; income: { avans?: number; zp?: number; fixed?: { avans?: boolean; zp?: boolean } }; got: { avans?: boolean; zp?: boolean }; plan: { avans?: PlanRow[]; zp?: PlanRow[]; other?: PlanRow[] } };
/** kind: spend — повседневная трата, payment — оплаченный платёж из плана, saving — отложено в копилку. */
export type Expense = { id: string; what: string; amount: number; category: string; wb: boolean; spent_on: string; created_at: string; kind: 'spend' | 'payment' | 'saving'; plan_ref: string | null; from_reserve: boolean };
/** target: live — на жизнь в текущем периоде, reserve — отложено на будущие платежи, wish — в копилку желания. */
export type Income = { id: string; what: string; amount: number; source: string; got_on: string; created_at: string; target: 'live' | 'reserve' | 'wish'; plan_ref: string | null; wish_id: string | null };
export type HealthItem = { id: string; name: string; kind: 'check' | 'count'; target?: number; time?: string; gcal_id?: string };
export type HealthLog = { day: string; item_id: string; value: number };
export type Wish = { id: string; title: string; note: string | null; image_url: string | null; area_id: string | null; project_id: string | null; target_sum: number | null; saved_sum: number; target_date: string | null; status: 'dream' | 'active' | 'done'; created_at: string };
export type Settings = {
  familyCalendarId?: string;
  wbLimit?: number;
  spendCats?: string[];
  planCats?: string[];
  autoSave?: boolean;
  /** Чем диктовать: микрофоном клавиатуры (по умолчанию, точнее всего), Yandex SpeechKit или распознаванием браузера. */
  voice?: 'keyboard' | 'yandex' | 'groq' | 'browser';
  /** Сферы по умолчанию уже созданы при первом входе. */
  seeded?: boolean;
  /** Оклад, надбавки, график, отпуска — для прогноза аванса, зарплаты и отпускных. */
  payroll?: import('./payroll').Payroll;
  /** Ежедневный чек-лист здоровья. */
  health?: HealthItem[];
  subscriptions?: { prefix: string; total: number }[];
  /** Отметки посещений по id события и оплаты абонемента. */
  trainMarks?: Record<string, import('./train').TrainMark>;
  trainPays?: import('./train').TrainPay[];
  /** Долги и кредиты с графиком погашения. */
  debts?: import('./debts').Debt[];
  /** План месяца с адвент-календарём («Новогодний декабрь»). */
  monthPlan?: import('./monthPlan').MonthPlan;
  /** Показывать план месяца со звёздочками (выключен). */
  monthPlanOn?: boolean;
  /** Премии и другие крупные выплаты со своим распределением. */
  bonuses?: import('./bonus').Bonus[];
};

/** Событие Google Календаря в том виде, в каком его отдаёт функция gcal. */
export type GEvent = {
  id: string; calendarId: string; family: boolean; title: string; link: string;
  start: string; end: string; allDay: boolean; attendees: string[]; fromOrganizer: boolean; recurring: boolean;
};

/** Что вернул разбор голоса. */
export type Parsed =
  | { type: 'task'; title: string; area_id: string | null; project_id: string | null; date: string | null; time: string | null; calendar?: boolean; people?: string[]; remind?: string | null }
  | { type: 'event'; title: string; area_id: string | null; project_id: string | null; date: string; end_date?: string | null; start: string | null; end: string | null; tz?: string | null; end_tz?: string | null; repeat: string | null; remind: string | null; people?: string[] }
  | { type: 'note'; title: string; area_id: string | null; project_id: string | null }
  | { type: 'expense'; what: string; amount: number; category: string; wb?: boolean; date: string | null }
  | { type: 'income'; what: string; amount: number; source: string; date: string | null; target?: 'live' | 'reserve' | 'wish'; wish_id?: string | null }
  | { type: 'health'; item_id: string; value: number }
  | { type: 'paid'; row_id: string; name: string; amount: number }
  | { type: 'project'; title: string; area_id: string | null; status: ProjectStatus; note: string | null }
  | { type: 'project_update'; project_id: string; was: string; status: ProjectStatus | null; note: string | null }
  | { type: 'event_update'; event_id: string; calendarId: string; was: string; title: string | null; date: string | null; start: string | null; end: string | null; remind?: string | null }
  | { type: 'event_delete'; event_id: string; calendarId: string; was: string }
  | { type: 'task_update'; item_id: string; was: string; title: string | null; date: string | null; time: string | null; done: boolean | null }
  | { type: 'wish'; title: string; area_id: string | null; target_sum: number | null };

export const DEFAULT_SPEND_CATS = ['Продукты', 'Кафе и доставка', 'Транспорт', 'Такси', 'Красота и уход', 'Одежда и обувь', 'Здоровье', 'Аптека', 'Милана', 'Быт и покупки', 'Вайлдберриз и Озон', 'Подарки и помощь', 'Развлечения', 'Спорт и балет', 'Обучение', 'Связь и подписки', 'Страхование', 'ЖКХ', 'Автомобиль', 'Путешествия', 'Налоги и штрафы', 'Прочее'];
export const DEFAULT_PLAN_CATS = ['ЖКХ и связь', 'Страхование', 'Инвестиции', 'Кредиты', 'Обучение моё', 'Милана', 'Балет и секции', 'Здоровье', 'Быт и покупки', 'Отпуск и поездки', 'Подарки и помощь', 'Прочее'];
export const INCOME_SOURCES = ['Отпускные', 'Премия', 'Заказы', 'Подработка', 'Подарки', 'Возвраты и кешбэк', 'Проценты', 'Прочее'];
export const DEFAULT_HEALTH: HealthItem[] = [
  { id: 'vit', name: 'Витамины', kind: 'check', time: '09:00' },
  { id: 'water', name: 'Вода', kind: 'count', target: 8 },
  { id: 'sleep', name: 'Сон до 23:00', kind: 'check' },
];
