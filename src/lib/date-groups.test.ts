import dayjs from 'dayjs'
import {
  formatDayOfMonth,
  formatMonth,
  getDayKey,
  getDefaultOpenMonth,
  getExpenseMonths,
  getMonthKey,
  getMonthRange,
  getRelativeDay,
  getWeekStartsOn,
  groupExpensesByDay,
  groupExpensesByMonth,
  isSameWeek,
  MONTH_KEY_PATTERN,
} from './date-groups'
import { getSpendingOverTime, getTotalGroupSpending } from './totals'

describe('getWeekStartsOn', () => {
  it('returns Monday (1) for German locale', () => {
    expect(getWeekStartsOn('de-DE')).toBe(1)
  })

  it('returns Sunday (0) for US English locale', () => {
    expect(getWeekStartsOn('en-US')).toBe(0)
  })

  it('falls back to Monday (1) when the locale cannot be parsed', () => {
    // An empty/malformed locale makes `new Intl.Locale` throw, exercising the
    // fallback path (also hit on engines without `Intl` week info).
    expect(getWeekStartsOn('')).toBe(1)
  })
})

describe('isSameWeek', () => {
  // 2024-01-01 is a Monday, 2024-01-07 a Sunday, 2024-01-08 the next Monday.
  const monday = dayjs('2024-01-01')
  const sameSunday = dayjs('2024-01-07')
  const nextMonday = dayjs('2024-01-08')
  const previousSunday = dayjs('2023-12-31')

  describe('with a Monday-based week (weekStartsOn = 1)', () => {
    it('groups Monday through the following Sunday together', () => {
      expect(isSameWeek(monday, sameSunday, 1)).toBe(true)
    })

    it('does not group the Sunday before Monday into the same week', () => {
      expect(isSameWeek(monday, previousSunday, 1)).toBe(false)
    })

    it('starts a new week on the following Monday', () => {
      expect(isSameWeek(monday, nextMonday, 1)).toBe(false)
    })
  })

  describe('with a Sunday-based week (weekStartsOn = 0)', () => {
    it('groups the Sunday before Monday into the same week', () => {
      expect(isSameWeek(monday, previousSunday, 0)).toBe(true)
    })

    it('does not group Monday with the following Sunday', () => {
      expect(isSameWeek(monday, sameSunday, 0)).toBe(false)
    })
  })

  it('ignores the time of day', () => {
    expect(
      isSameWeek(dayjs('2024-01-01T23:59:59'), dayjs('2024-01-01T00:00:00'), 1),
    ).toBe(true)
  })
})

/**
 * `expenseDate` is a DATE column, so it is carried at UTC midnight. Read in the
 * local timezone it lands on the previous day west of UTC, which moves the
 * first of a month to the month before. A host at UTC takes the passing side of
 * that, so the suite runs pinned on each side of UTC (see jest.config.ts).
 */
const date = (day: string) => new Date(`${day}T00:00:00.000Z`)

describe('getDayKey and getMonthKey', () => {
  it.each([
    ['2026-12-01', '2026-12'],
    ['2026-12-31', '2026-12'],
    ['2027-01-01', '2027-01'],
    ['2024-02-29', '2024-02'],
    ['0026-12-30', '0026-12'],
  ])('keep the stored day of %s', (day, month) => {
    expect(getDayKey(date(day))).toBe(day)
    expect(getMonthKey(date(day))).toBe(month)
  })

  it('cope with a year of more than four digits', () => {
    const month = getMonthKey(date('+012026-03-01'))
    expect(month).toBe('12026-03')
    expect(month).toMatch(MONTH_KEY_PATTERN)
    expect(getMonthRange(month).gte).toEqual(date('+012026-03-01'))
  })
})

describe('MONTH_KEY_PATTERN', () => {
  it.each(['2026-00', '2026-13', '2026-1', '26-01', '2026-01-01', '', 'x'])(
    'rejects %p',
    (month) => expect(month).not.toMatch(MONTH_KEY_PATTERN),
  )
})

describe('getMonthRange', () => {
  it.each([
    ['2026-11', '2026-11-01', '2026-12-01'],
    ['2026-12', '2026-12-01', '2027-01-01'],
    ['2027-01', '2027-01-01', '2027-02-01'],
    ['2024-02', '2024-02-01', '2024-03-01'],
    ['2025-02', '2025-02-01', '2025-03-01'],
    // `Date.UTC` would take this for 1926.
    ['0026-12', '0026-12-01', '0027-01-01'],
  ])('spans %s from its first day to the next month', (month, gte, lt) => {
    expect(getMonthRange(month)).toEqual({ gte: date(gte), lt: date(lt) })
  })

  it('includes 29 February of a leap year', () => {
    const { gte, lt } = getMonthRange('2024-02')
    const leapDay = date('2024-02-29')
    expect(leapDay >= gte && leapDay < lt).toBe(true)
  })
})

describe('getExpenseMonths', () => {
  const day = (
    expenseDate: string,
    amount: number,
    isReimbursement = false,
    count = 1,
  ) => ({ expenseDate: date(expenseDate), amount, isReimbursement, count })

  it('adds days up into months, newest first', () => {
    expect(
      getExpenseMonths([
        day('2026-12-31', 100, false, 2),
        day('2027-01-01', 5),
        day('2026-12-01', 30),
        day('2026-11-30', 7),
      ]),
    ).toEqual([
      { month: '2027-01', total: 5, count: 1 },
      { month: '2026-12', total: 130, count: 3 },
      { month: '2026-11', total: 7, count: 1 },
    ])
  })

  it('counts reimbursements without adding them, and subtracts income', () => {
    expect(
      getExpenseMonths([
        day('2026-12-10', 100),
        day('2026-12-10', 40, true),
        day('2026-12-11', -150),
        day('2026-11-10', 40, true),
      ]),
    ).toEqual([
      { month: '2026-12', total: -50, count: 3 },
      { month: '2026-11', total: 0, count: 1 },
    ])
  })

  it('returns nothing for a group without expenses', () => {
    expect(getExpenseMonths([])).toEqual([])
  })

  it('agrees with the totals of the stats', () => {
    const expenses = [
      day('2026-12-31', 1_000_000_000),
      day('2026-12-31', 1_000_000_000),
      day('2026-12-01', 1_000_000_000),
      day('2026-12-05', 999, true),
      day('2026-12-06', -250),
      day('2026-11-30', 12_34),
      day('2026-10-02', 50, true),
      day('2026-09-15', 1),
    ]
    const asExpenses = (list: typeof expenses) =>
      list as unknown as Parameters<typeof getTotalGroupSpending>[0]
    const months = getExpenseMonths(expenses)

    for (const { month, total } of months) {
      expect(total).toBe(
        getTotalGroupSpending(
          asExpenses(
            expenses.filter((e) => getMonthKey(e.expenseDate) === month),
          ),
        ),
      )
    }
    // The stats also fill in the months without any spending.
    for (const { month, total } of getSpendingOverTime(asExpenses(expenses))) {
      expect(months.find((m) => m.month === month)?.total ?? 0).toBe(total)
    }
    expect(months[0].total).toBe(2_999_999_750)
  })
})

describe('getDefaultOpenMonth', () => {
  const months = ['2027-02', '2026-12', '2026-10', '2025-12']

  it('opens the current month when it has expenses', () => {
    expect(getDefaultOpenMonth(months, new Date(2026, 11, 30))).toBe('2026-12')
  })

  it('opens the latest past month otherwise', () => {
    expect(getDefaultOpenMonth(months, new Date(2026, 10, 1))).toBe('2026-10')
    expect(getDefaultOpenMonth(months, new Date(2027, 0, 1))).toBe('2026-12')
  })

  it('opens the nearest month when they are all in the future', () => {
    expect(getDefaultOpenMonth(months, new Date(2025, 0, 1))).toBe('2025-12')
  })

  // The first and last minutes of a month are in another month in UTC, on one
  // side of it or the other.
  it('goes by the local calendar', () => {
    const list = ['2026-12', '2026-11']
    expect(getDefaultOpenMonth(list, new Date(2026, 10, 30, 23, 59))).toBe(
      '2026-11',
    )
    expect(getDefaultOpenMonth(list, new Date(2026, 11, 1, 0, 1))).toBe(
      '2026-12',
    )
  })

  it('orders months by date rather than as text', () => {
    expect(
      getDefaultOpenMonth(['12026-01', '2026-12'], new Date(2026, 11, 1)),
    ).toBe('2026-12')
  })

  it('opens nothing in an empty group', () => {
    expect(getDefaultOpenMonth([], new Date())).toBeUndefined()
  })
})

describe('groupExpensesByMonth and groupExpensesByDay', () => {
  const expenses = [
    { id: 'a', expenseDate: date('2027-01-01') },
    { id: 'b', expenseDate: date('2026-12-31') },
    { id: 'c', expenseDate: date('2026-12-31') },
    { id: 'd', expenseDate: date('2026-12-01') },
    { id: 'e', expenseDate: date('2026-11-30') },
  ]
  const ids = (list: { id: string }[]) => list.map(({ id }) => id).join('')

  it('group by the stored month, in the order given', () => {
    expect(
      groupExpensesByMonth(expenses).map((m) => [m.month, ids(m.expenses)]),
    ).toEqual([
      ['2027-01', 'a'],
      ['2026-12', 'bcd'],
      ['2026-11', 'e'],
    ])
  })

  it('group by the stored day, in the order given', () => {
    expect(
      groupExpensesByDay(expenses).map((d) => [d.day, ids(d.expenses)]),
    ).toEqual([
      ['2027-01-01', 'a'],
      ['2026-12-31', 'bc'],
      ['2026-12-01', 'd'],
      ['2026-11-30', 'e'],
    ])
  })
})

describe('getRelativeDay', () => {
  it.each([
    [new Date(2027, 0, 1, 0, 1)],
    [new Date(2027, 0, 1, 12)],
    [new Date(2027, 0, 1, 23, 59)],
  ])('goes by the local calendar at %s', (now) => {
    expect(getRelativeDay('2027-01-01', now)).toBe('today')
    expect(getRelativeDay('2026-12-31', now)).toBe('yesterday')
    expect(getRelativeDay('2026-12-30', now)).toBeNull()
    expect(getRelativeDay('2027-01-02', now)).toBeNull()
  })

  it('finds yesterday across a leap day', () => {
    expect(getRelativeDay('2024-02-29', new Date(2024, 2, 1))).toBe('yesterday')
  })
})

describe('formatting', () => {
  it('names the stored month', () => {
    expect(formatMonth('2026-12', 'en-US')).toBe('December 2026')
    expect(formatMonth('2027-01', 'fr-FR')).toBe('janvier 2027')
  })

  it('names the stored day', () => {
    expect(formatDayOfMonth(date('2026-12-30'), 'en-US')).toBe('Wed 30')
    expect(formatDayOfMonth(date('2026-12-01'), 'es')).toBe('mar 1')
  })
})
