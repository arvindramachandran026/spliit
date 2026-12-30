import {
  getClosestExpenses,
  getGroupExpenseMonths,
  getGroupExpenses,
  getSuggestedCategoryId,
  updateExpense,
} from './api'
import { prisma } from './prisma'
import { ExpenseFormValues } from './schemas'

jest.mock('./prisma', () => ({
  prisma: {
    $transaction: jest.fn(),
    activity: { create: jest.fn() },
    expense: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      groupBy: jest.fn(),
      update: jest.fn(),
    },
    group: { findUnique: jest.fn() },
    recurringExpenseLink: { findMany: jest.fn() },
  },
}))

let mockIdCount = 0
jest.mock('./random', () => ({
  randomId: () => `random-id-${++mockIdCount}`,
}))

describe('getGroupExpenses', () => {
  it('copies the documents of a recurring expense to the next occurrence instead of moving them', async () => {
    const document = {
      id: 'document-1',
      url: 'https://example.com/receipt.jpg',
      width: 800,
      height: 600,
      expenseId: 'expense-1',
    }
    const currentFrameExpense = {
      id: 'expense-1',
      groupId: 'group-1',
      title: 'Rent',
      amount: 1000,
      categoryId: 0,
      paidById: 'participant-1',
      recurrenceRule: 'DAILY',
      createdAt: new Date(),
      category: null,
      paidBy: { id: 'participant-1' },
      paidFor: [
        { expenseId: 'expense-1', participantId: 'participant-1', shares: 1 },
      ],
      documents: [document],
    }

    const createExpense = jest.fn(async ({ data }) => ({
      ...currentFrameExpense,
      id: data.id,
      createdAt: new Date(),
    }))
    const transaction = {
      expense: { create: createExpense },
      recurringExpenseLink: { update: jest.fn() },
    }

    jest.mocked(prisma.recurringExpenseLink.findMany).mockResolvedValue([
      {
        id: 'link-1',
        groupId: 'group-1',
        currentFrameExpenseId: 'expense-1',
        // An hour ago, so exactly one daily occurrence is due.
        nextExpenseDate: new Date(Date.now() - 60 * 60 * 1000),
        nextExpenseCreatedAt: null,
        currentFrameExpense,
      },
    ] as never)
    jest
      .mocked(prisma.$transaction)
      .mockImplementation((async (callback: (tx: unknown) => unknown) =>
        callback(transaction)) as never)
    jest.mocked(prisma.expense.findMany).mockResolvedValue([])

    await getGroupExpenses('group-1')

    expect(createExpense).toHaveBeenCalledTimes(1)
    const { documents } = createExpense.mock.calls[0][0].data
    expect(documents).toEqual({
      createMany: {
        data: [
          {
            id: expect.any(String),
            url: document.url,
            width: document.width,
            height: document.height,
          },
        ],
      },
    })
    // Reusing the id would point the existing document at the new expense
    // and take it away from the expense it was uploaded for.
    expect(documents.createMany.data[0].id).not.toBe(document.id)
  })
})

describe('getGroupExpenses filters', () => {
  const where = () =>
    jest.mocked(prisma.expense.findMany).mock.lastCall![0]!.where!

  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(prisma.recurringExpenseLink.findMany).mockResolvedValue([])
    jest.mocked(prisma.expense.findMany).mockResolvedValue([])
  })

  it('reads every month unless given one', async () => {
    await getGroupExpenses('group-1', { offset: 0, length: 21, filter: '' })
    expect(where()).toEqual({ groupId: 'group-1' })
  })

  it('restricts the dates to a month, along with a search', async () => {
    await getGroupExpenses('group-1', { month: '2026-12', filter: 'rent' })
    expect(where()).toEqual({
      groupId: 'group-1',
      expenseDate: {
        gte: new Date('2026-12-01T00:00:00.000Z'),
        lt: new Date('2027-01-01T00:00:00.000Z'),
      },
      OR: expect.any(Array),
    })
  })
})

describe('getClosestExpenses', () => {
  type Row = {
    id: string
    groupId: string
    amount: number
    expenseDate: Date
    createdAt: Date
  }
  type Query = {
    where: {
      groupId: string
      id?: { in: string[] }
      amount?: { gt?: number; gte?: number; lt?: number; lte?: number }
    }
    orderBy?: Partial<Record<keyof Row, 'asc' | 'desc'>>[]
    take?: number
  }

  let rows: Row[]
  const add = (id: string, amount: number, overrides: Partial<Row> = {}) =>
    rows.push({
      id,
      groupId: 'group-1',
      amount,
      expenseDate: new Date('2026-12-01T00:00:00.000Z'),
      createdAt: new Date('2026-12-01T10:00:00.000Z'),
      ...overrides,
    })
  const closestIds = async (amount: number) =>
    (await getClosestExpenses('group-1', amount)).map(({ id }) => id)

  beforeEach(() => {
    jest.clearAllMocks()
    rows = []
    // Does what the database would with these queries.
    jest.mocked(prisma.expense.findMany).mockImplementation((async ({
      where: { groupId, id, amount = {} },
      orderBy = [],
      take,
    }: Query) => {
      const { gt, gte, lt, lte } = amount
      return rows
        .filter(
          (row) =>
            row.groupId === groupId &&
            (!id || id.in.includes(row.id)) &&
            (gt === undefined || row.amount > gt) &&
            (gte === undefined || row.amount >= gte) &&
            (lt === undefined || row.amount < lt) &&
            (lte === undefined || row.amount <= lte),
        )
        .sort((a, b) => {
          for (const order of orderBy) {
            const [[key, direction]] = Object.entries(order) as [
              keyof Row,
              string,
            ][]
            if (a[key] < b[key]) return direction === 'asc' ? -1 : 1
            if (a[key] > b[key]) return direction === 'asc' ? 1 : -1
          }
          return 0
        })
        .slice(0, take)
    }) as never)
  })

  it('sorts amounts by closeness, above and below', async () => {
    add('far', 90_000)
    add('less', 47_500)
    add('exact', 50_000)
    add('more', 51_000)
    expect(await closestIds(50_000)).toEqual(['exact', 'more', 'less', 'far'])
  })

  it('compares incomes by their magnitude', async () => {
    add('expense', 49_000)
    add('income', -50_000)
    add('income-more', -50_500)
    add('income-less', -48_000)
    expect(await closestIds(50_000)).toEqual([
      'income',
      'income-more',
      'expense',
      'income-less',
    ])
  })

  it('breaks ties by newest first, then by id', async () => {
    const newer = { expenseDate: new Date('2026-12-02T00:00:00.000Z') }
    add('c-same', 51_000)
    add('b-same', -49_000)
    add('created-later', 49_000, {
      createdAt: new Date('2026-12-01T11:00:00.000Z'),
    })
    add('newer', -51_000, newer)
    expect(await closestIds(50_000)).toEqual([
      'newer',
      'created-later',
      'b-same',
      'c-same',
    ])
  })

  it('returns 10 expenses, from a bounded number of rows', async () => {
    for (let i = 1; i <= 50; i++) {
      add(`above-${i}`, 1_000 + i * 2)
      add(`below-${i}`, 1_000 - i * 2 - 1)
    }
    expect(await closestIds(1_000)).toEqual(
      [1, 2, 3, 4, 5].flatMap((i) => [`above-${i}`, `below-${i}`]),
    )
    for (const [query] of jest.mocked(prisma.expense.findMany).mock.calls)
      expect(
        query!.take ?? (query!.where!.id as { in: string[] }).in.length,
      ).toBe(10)
  })

  it('keeps the newest of more ties than it returns', async () => {
    for (let i = 10; i < 30; i++)
      add(`expense-${i}`, 1_000, {
        createdAt: new Date(`2026-12-01T10:00:${i}.000Z`),
      })
    expect(await closestIds(1_000)).toEqual(
      Array.from({ length: 10 }, (_, i) => `expense-${29 - i}`),
    )
  })

  it('never reads another group', async () => {
    add('own', 90_000)
    add('other', 50_000, { groupId: 'group-2' })
    expect(await closestIds(50_000)).toEqual(['own'])
    for (const [query] of jest.mocked(prisma.expense.findMany).mock.calls)
      expect(query!.where!.groupId).toBe('group-1')
  })

  it('returns nothing for an empty group, nor creates recurring expenses', async () => {
    expect(await closestIds(2 ** 31 - 1)).toEqual([])
    expect(prisma.recurringExpenseLink.findMany).not.toHaveBeenCalled()
  })
})

describe('getGroupExpenseMonths', () => {
  it('creates the due recurring expenses, then adds up the group', async () => {
    const calls: string[] = []
    jest
      .mocked(prisma.recurringExpenseLink.findMany)
      .mockImplementation((async () => {
        calls.push('recurring')
        return []
      }) as never)
    jest.mocked(prisma.expense.groupBy).mockImplementation((async () => {
      calls.push('groupBy')
      return [
        {
          expenseDate: new Date('2026-12-01T00:00:00.000Z'),
          isReimbursement: false,
          _sum: { amount: 3_000_000_000 },
          _count: { _all: 3 },
        },
        {
          expenseDate: new Date('2026-12-01T00:00:00.000Z'),
          isReimbursement: true,
          _sum: { amount: 500 },
          _count: { _all: 1 },
        },
      ]
    }) as never)

    expect(await getGroupExpenseMonths('group-1')).toEqual([
      { month: '2026-12', total: 3_000_000_000, count: 4 },
    ])
    expect(calls).toEqual(['recurring', 'groupBy'])
    expect(jest.mocked(prisma.expense.groupBy).mock.lastCall![0].where).toEqual(
      { groupId: 'group-1' },
    )
  })
})

describe('getSuggestedCategoryId', () => {
  const findMany = jest.mocked(prisma.expense.findMany)
  const stored = [
    { groupId: 'group-1', title: 'Swiggy', categoryId: 9 },
    { groupId: 'group-1', title: 'Uber', categoryId: 0 },
    { groupId: 'group-1', title: 'Uber', categoryId: 1 },
    { groupId: 'group-1', title: 'Zomato', categoryId: 23, repaid: true },
    { groupId: 'group-2', title: 'Netflix', categoryId: 5 },
  ]

  beforeEach(() => {
    jest.clearAllMocks()
    findMany.mockImplementation((async ({
      where,
    }: {
      where: {
        groupId: string
        isReimbursement: boolean
        categoryId: { notIn: number[] }
      }
    }) =>
      stored.filter(
        (expense) =>
          expense.groupId === where.groupId &&
          !!expense.repaid === where.isReimbursement &&
          !where.categoryId.notIn.includes(expense.categoryId),
      )) as never)
  })

  it('prefers what the group chose before to the keywords', async () => {
    expect(await getSuggestedCategoryId('group-1', 'swiggy 2')).toBe(9)
    expect(await getSuggestedCategoryId('group-2', 'swiggy 2')).toBe(8)
  })

  it('does not learn from another group', async () => {
    expect(await getSuggestedCategoryId('group-2', 'Netflix')).toBe(5)
    expect(await getSuggestedCategoryId('group-1', 'Netflix')).toBe(2)
  })

  it('ignores General, Payment and reimbursements', async () => {
    expect(await getSuggestedCategoryId('group-1', 'Uber')).toBe(35)
    expect(await getSuggestedCategoryId('group-1', 'Zomato')).toBe(8)
  })

  it('returns null when nothing matches', async () => {
    expect(await getSuggestedCategoryId('group-1', 'Stuff')).toBeNull()
  })

  it('reads a bounded number of recent expenses and nothing else', async () => {
    await getSuggestedCategoryId('group-1', 'Uber')

    expect(findMany).toHaveBeenCalledTimes(1)
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: { title: true, categoryId: true },
        orderBy: [
          { expenseDate: 'desc' },
          { createdAt: 'desc' },
          { id: 'asc' },
        ],
        take: 500,
      }),
    )
    // Creating the recurring expenses that are due would start with this.
    expect(prisma.recurringExpenseLink.findMany).not.toHaveBeenCalled()
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })
})

describe('createRecurringExpenses', () => {
  const day = (date: Date) => date.toISOString().slice(0, 10)

  function setUp({
    recurrenceRule,
    expenseDate,
    nextExpenseDate,
    anchorDay,
  }: {
    recurrenceRule: string | null
    expenseDate: Date
    nextExpenseDate: Date
    anchorDay: number | null
  }) {
    const currentFrameExpense = {
      id: 'expense-1',
      groupId: 'group-1',
      title: 'Rent',
      amount: 1000,
      categoryId: 0,
      paidById: 'participant-1',
      recurrenceRule,
      expenseDate,
      createdAt: new Date(),
      category: null,
      paidBy: { id: 'participant-1' },
      paidFor: [],
      documents: [],
    }
    const createExpense = jest.fn(async ({ data }) => ({
      ...currentFrameExpense,
      id: data.id,
      expenseDate: data.expenseDate,
      createdAt: new Date(),
    }))
    const updateLink = jest.fn()
    const transaction = {
      expense: { create: createExpense },
      recurringExpenseLink: { update: updateLink },
    }
    jest.mocked(prisma.recurringExpenseLink.findMany).mockResolvedValue([
      {
        id: 'link-1',
        groupId: 'group-1',
        currentFrameExpenseId: 'expense-1',
        nextExpenseDate,
        nextExpenseCreatedAt: null,
        anchorDay,
        currentFrameExpense,
      },
    ] as never)
    jest
      .mocked(prisma.$transaction)
      .mockImplementation((async (callback: (tx: unknown) => unknown) =>
        callback(transaction)) as never)
    jest.mocked(prisma.expense.findMany).mockResolvedValue([])
    return { createExpense, updateLink }
  }

  beforeEach(() => jest.clearAllMocks())

  it.each([null, 'NONE'])(
    'creates nothing and returns when the rule is %p',
    async (recurrenceRule) => {
      const { createExpense } = setUp({
        recurrenceRule,
        expenseDate: new Date(Date.UTC(2025, 0, 31)),
        nextExpenseDate: new Date(Date.UTC(2025, 1, 28)),
        anchorDay: null,
      })

      await getGroupExpenses('group-1')

      expect(createExpense).not.toHaveBeenCalled()
    },
  )

  it('keeps the stored anchor day across a short month', async () => {
    const { createExpense } = setUp({
      recurrenceRule: 'MONTHLY',
      expenseDate: new Date(Date.UTC(2025, 0, 31)),
      nextExpenseDate: new Date(Date.UTC(2025, 1, 28)),
      anchorDay: 31,
    })

    await getGroupExpenses('group-1')

    const created = createExpense.mock.calls.map(([{ data }]) => data)
    expect(day(created[0].expenseDate)).toBe('2025-02-28')
    expect(day(created[1].expenseDate)).toBe('2025-03-31')
    expect(created[0].recurringExpenseLink.create.anchorDay).toBe(31)
  })

  it('derives the anchor day of a link created before the column existed', async () => {
    const { createExpense, updateLink } = setUp({
      recurrenceRule: 'MONTHLY',
      expenseDate: new Date(Date.UTC(2025, 0, 31)),
      nextExpenseDate: new Date(Date.UTC(2025, 1, 28)),
      anchorDay: null,
    })

    await getGroupExpenses('group-1')

    const created = createExpense.mock.calls.map(([{ data }]) => data)
    expect(day(created[1].expenseDate)).toBe('2025-03-31')
    expect(created[0].recurringExpenseLink.create.anchorDay).toBe(31)
    expect(updateLink.mock.calls[0][0].data.anchorDay).toBe(31)
  })

  it('repeats a yearly expense on 29 February in common years', async () => {
    const { createExpense } = setUp({
      recurrenceRule: 'YEARLY',
      expenseDate: new Date(Date.UTC(2024, 1, 29)),
      nextExpenseDate: new Date(Date.UTC(2025, 1, 28)),
      anchorDay: null,
    })

    await getGroupExpenses('group-1')

    const created = createExpense.mock.calls.map(([{ data }]) => data)
    expect(day(created[0].expenseDate)).toBe('2025-02-28')
    expect(day(created[1].expenseDate)).toBe('2026-02-28')
    expect(created[0].recurringExpenseLink.create.anchorDay).toBe(29)
  })
})

describe('updateExpense', () => {
  const existingExpense = {
    id: 'expense-1',
    groupId: 'group-1',
    title: 'Rent',
    expenseDate: new Date(Date.UTC(2025, 0, 15)),
    recurrenceRule: 'MONTHLY',
    paidFor: [{ expenseId: 'expense-1', participantId: 'participant-1' }],
    documents: [],
    recurringExpenseLink: {
      id: 'link-1',
      nextExpenseCreatedAt: null,
      nextExpenseDate: new Date(Date.UTC(2025, 1, 15)),
      anchorDay: 15,
    },
  }

  const formValues = (
    overrides: Partial<ExpenseFormValues>,
  ): ExpenseFormValues =>
    ({
      expenseDate: existingExpense.expenseDate,
      title: 'Rent',
      category: 0,
      amount: 1000,
      paidBy: 'participant-1',
      paidFor: [{ participant: 'participant-1', shares: 1 }],
      splitMode: 'EVENLY',
      isReimbursement: false,
      documents: [],
      recurrenceRule: 'MONTHLY',
      ...overrides,
    }) as ExpenseFormValues

  async function linkUpdate(values: ExpenseFormValues) {
    jest.mocked(prisma.group.findUnique).mockResolvedValue({
      id: 'group-1',
      participants: [{ id: 'participant-1' }],
    } as never)
    jest
      .mocked(prisma.expense.findUnique)
      .mockResolvedValue(existingExpense as never)
    await updateExpense('group-1', 'expense-1', values)
    return jest.mocked(prisma.expense.update).mock.calls[0][0].data
      .recurringExpenseLink
  }

  beforeEach(() => jest.clearAllMocks())

  it('reschedules the next occurrence from the new expense date', async () => {
    const link = await linkUpdate(
      formValues({ expenseDate: new Date(Date.UTC(2025, 0, 31)) }),
    )

    expect(link).toEqual({
      update: {
        nextExpenseDate: new Date(Date.UTC(2025, 1, 28)),
        anchorDay: 31,
      },
      delete: false,
    })
  })

  it('leaves the link alone when neither the date nor the rule changes', async () => {
    const link = await linkUpdate(formValues({ title: 'New rent' }))

    expect(link).toEqual({ delete: false })
  })

  it('only deletes the link when the rule is switched to NONE', async () => {
    const link = await linkUpdate(
      formValues({
        recurrenceRule: 'NONE',
        expenseDate: new Date(Date.UTC(2025, 0, 31)),
      }),
    )

    expect(link).toEqual({ delete: true })
  })

  it('schedules the next occurrence a year later when switching to yearly', async () => {
    const link = await linkUpdate(formValues({ recurrenceRule: 'YEARLY' }))

    expect(link?.update).toEqual({
      nextExpenseDate: new Date(Date.UTC(2026, 0, 15)),
      anchorDay: 15,
    })
  })

  it('clears the anchor day when switching to weekly', async () => {
    const link = await linkUpdate(formValues({ recurrenceRule: 'WEEKLY' }))

    expect(link?.update).toEqual({
      nextExpenseDate: new Date(Date.UTC(2025, 0, 22)),
      anchorDay: null,
    })
  })
})
