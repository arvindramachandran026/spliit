import type { Dayjs } from 'dayjs'

/**
 * Determine the first day of the week for a given locale, expressed using
 * dayjs' day index convention (0 = Sunday, 1 = Monday, … 6 = Saturday).
 *
 * The value is derived from the platform `Intl.Locale` week information
 * (e.g. Monday for `de-DE`, Sunday for `en-US`). When that information is
 * unavailable, we fall back to Monday, which is the correct default for the
 * large majority of the app's supported locales.
 */
export function getWeekStartsOn(locale: string): number {
  try {
    const intlLocale = new Intl.Locale(locale) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number }
      weekInfo?: { firstDay: number }
    }
    // `firstDay` is 1..7 (Monday..Sunday). Convert to dayjs' 0..6 (Sunday..Saturday).
    const firstDay =
      intlLocale.getWeekInfo?.().firstDay ?? intlLocale.weekInfo?.firstDay
    if (firstDay) return firstDay % 7
  } catch {
    // Unsupported locale or missing Intl week info: fall through to the default.
  }
  return 1
}

/**
 * Return the start of the week containing `date`, honouring the given
 * first-day-of-week. Independent of dayjs' globally configured locale so the
 * result is deterministic.
 */
function startOfWeek(date: Dayjs, weekStartsOn: number): Dayjs {
  const diff = (date.day() - weekStartsOn + 7) % 7
  return date.subtract(diff, 'day').startOf('day')
}

/**
 * Whether `a` and `b` fall in the same week, where the week starts on
 * `weekStartsOn` (0 = Sunday … 6 = Saturday).
 */
export function isSameWeek(a: Dayjs, b: Dayjs, weekStartsOn: number): boolean {
  return startOfWeek(a, weekStartsOn).isSame(
    startOfWeek(b, weekStartsOn),
    'day',
  )
}

/** Matches a month key, `YYYY-MM`. The date field accepts years past 9999. */
export const MONTH_KEY_PATTERN = /^\d{4,6}-(0[1-9]|1[0-2])$/

const pad = (value: number, length: number) =>
  String(value).padStart(length, '0')

const toDayKey = (year: number, monthIndex: number, day: number) =>
  `${pad(year, 4)}-${pad(monthIndex + 1, 2)}-${pad(day, 2)}`

/**
 * The calendar day of a DATE column value, as `YYYY-MM-DD`.
 *
 * Such a value is carried at UTC midnight, so the day is read from the UTC
 * components: the local ones would give the previous day west of UTC.
 */
export function getDayKey(date: Date): string {
  return toDayKey(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
}

/** The calendar month of a DATE column value, as `YYYY-MM`. */
export function getMonthKey(date: Date): string {
  return getDayKey(date).slice(0, -3)
}

/** UTC midnight on the first day of a month; `monthIndex` may overflow. */
function firstOfMonth(year: number, monthIndex: number): Date {
  // Not `Date.UTC`, which reads the years 0 to 99 as 1900 to 1999.
  const date = new Date(0)
  date.setUTCFullYear(year, monthIndex, 1)
  return date
}

/** The dates of a `YYYY-MM` month: from `gte` up to, but excluding, `lt`. */
export function getMonthRange(month: string): { gte: Date; lt: Date } {
  const [year, monthNumber] = month.split('-').map(Number)
  return {
    gte: firstOfMonth(year, monthNumber - 1),
    lt: firstOfMonth(year, monthNumber),
  }
}

/** Months on a continuous scale, as keys of different lengths do not sort. */
function monthOrdinal(month: string): number {
  const [year, monthNumber] = month.split('-').map(Number)
  return year * 12 + monthNumber
}

export type ExpenseMonth = {
  /** `YYYY-MM` */
  month: string
  /** Spending in minor units, reimbursements excluded as in the stats. */
  total: number
  /** Every expense of the month, reimbursements included. */
  count: number
}

/**
 * Adds up per-day subtotals into months, newest first. A month holding nothing
 * but reimbursements is kept, with a total of zero.
 */
export function getExpenseMonths(
  subtotals: {
    expenseDate: Date
    isReimbursement: boolean
    amount: number
    count: number
  }[],
): ExpenseMonth[] {
  const months = new Map<string, ExpenseMonth>()
  for (const { expenseDate, isReimbursement, amount, count } of subtotals) {
    const month = getMonthKey(expenseDate)
    const entry = months.get(month) ?? { month, total: 0, count: 0 }
    if (!isReimbursement) entry.total += amount
    entry.count += count
    months.set(month, entry)
  }
  return [...months.values()].sort(
    (a, b) => monthOrdinal(b.month) - monthOrdinal(a.month),
  )
}

/**
 * The month opened by default: the latest one that is not after the current
 * month or, when they all are, the nearest one.
 *
 * `today` is the user's own calendar day, hence read in local time.
 */
export function getDefaultOpenMonth(
  months: string[],
  today: Date,
): string | undefined {
  const current = today.getFullYear() * 12 + today.getMonth() + 1
  const newestFirst = [...months].sort(
    (a, b) => monthOrdinal(b) - monthOrdinal(a),
  )
  return (
    newestFirst.find((month) => monthOrdinal(month) <= current) ??
    newestFirst.at(-1)
  )
}

export type ExpenseDay<T> = { day: string; date: Date; expenses: T[] }

/** Groups expenses by calendar day, keeping the order they come in. */
export function groupExpensesByDay<T extends { expenseDate: Date }>(
  expenses: T[],
): ExpenseDay<T>[] {
  const days = new Map<string, ExpenseDay<T>>()
  for (const expense of expenses) {
    const day = getDayKey(expense.expenseDate)
    const entry = days.get(day)
    if (entry) entry.expenses.push(expense)
    else days.set(day, { day, date: expense.expenseDate, expenses: [expense] })
  }
  return [...days.values()]
}

/** Groups expenses by calendar month, keeping the order they come in. */
export function groupExpensesByMonth<T extends { expenseDate: Date }>(
  expenses: T[],
): { month: string; expenses: T[] }[] {
  const months = new Map<string, T[]>()
  for (const expense of expenses) {
    const month = getMonthKey(expense.expenseDate)
    const entry = months.get(month)
    if (entry) entry.push(expense)
    else months.set(month, [expense])
  }
  return [...months].map(([month, expenses]) => ({ month, expenses }))
}

/**
 * Whether a `YYYY-MM-DD` day is the user's today or yesterday. `today` is the
 * user's own calendar day, hence read in local time.
 */
export function getRelativeDay(
  day: string,
  today: Date,
): 'today' | 'yesterday' | null {
  const [year, monthIndex, date] = [
    today.getFullYear(),
    today.getMonth(),
    today.getDate(),
  ]
  if (day === toDayKey(year, monthIndex, date)) return 'today'
  const yesterday = new Date(year, monthIndex, date - 1)
  return day ===
    toDayKey(yesterday.getFullYear(), yesterday.getMonth(), yesterday.getDate())
    ? 'yesterday'
    : null
}

/** Formats a `YYYY-MM` month in full, e.g. "December 2026". */
export function formatMonth(month: string, locale: string): string {
  return getMonthRange(month).gte.toLocaleDateString(locale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

/** Formats a DATE column value as a day within its month, e.g. "Wed 30". */
export function formatDayOfMonth(date: Date, locale: string): string {
  const format = (options: Intl.DateTimeFormatOptions) =>
    date.toLocaleDateString(locale, { ...options, timeZone: 'UTC' })
  // English gets "30 Wed" from Intl, unlike the "Wed, Dec 30" of longer dates.
  return locale.startsWith('en')
    ? `${format({ weekday: 'short' })} ${format({ day: 'numeric' })}`
    : format({ weekday: 'short', day: 'numeric' })
}
