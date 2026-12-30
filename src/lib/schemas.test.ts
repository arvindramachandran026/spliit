import { getCurrency } from './currency'
import {
  expenseFormSchema,
  getTypedExpenseSchema,
  savedExpenseSchema,
} from './schemas'

function byAmountExpense(amount: string, shares: string[]) {
  return {
    expenseDate: new Date('2026-09-01'),
    title: 'Dinner',
    amount,
    paidBy: 'a',
    splitMode: 'BY_AMOUNT',
    saveDefaultSplittingOptions: false,
    isReimbursement: false,
    paidFor: shares.map((shares, i) => ({ participant: `p${i}`, shares })),
  }
}

function issueMessages(input: unknown): string[] {
  const result = expenseFormSchema.safeParse(input)
  return result.success ? [] : result.error.issues.map((i) => i.message)
}

describe('expenseFormSchema, split by amount', () => {
  it('accepts amounts that add up to the expense amount', () => {
    expect(
      issueMessages(
        byAmountExpense('524.34', [
          '110.11',
          '209.74',
          '104.87',
          '89.14',
          '10.48',
        ]),
      ),
    ).toEqual([])
  })

  it('rejects amounts one cent off', () => {
    expect(
      issueMessages(
        byAmountExpense('524.34', [
          '110.11',
          '209.74',
          '104.87',
          '89.14',
          '10.49',
        ]),
      ),
    ).toEqual(['amountSum'])
  })

  it('sums amounts typed with a decimal comma', () => {
    expect(
      issueMessages(byAmountExpense('100', ['50', '30', '20,00'])),
    ).toEqual([])
  })

  it('reports an emptied amount instead of throwing on it', () => {
    expect(issueMessages(byAmountExpense('100', ['60', '']))).toEqual([
      'noZeroShares',
      'amountSum',
    ])
  })
})

describe('expenseFormSchema, date', () => {
  const messagesFor = (expenseDate: string) =>
    issueMessages({
      ...byAmountExpense('100', ['60', '40']),
      expenseDate: new Date(expenseDate),
    })

  it.each(['2000-01-01', '2026-12-30', '2099-12-31'])('accepts %s', (date) => {
    expect(messagesFor(date)).toEqual([])
  })

  it.each(['0026-12-30', '1999-12-31', '2100-01-01', '+020260-12-30'])(
    'rejects %s',
    (date) => {
      expect(messagesFor(date)).toEqual(['dateYear'])
    },
  )
})

describe('limits of what can be saved', () => {
  const evenly = (overrides: object) => ({
    ...byAmountExpense('100', ['1', '1']),
    splitMode: 'EVENLY',
    ...overrides,
  })
  const problems = (
    schema: Pick<typeof expenseFormSchema, 'safeParse'>,
    overrides: object,
  ) => {
    const result = schema.safeParse(evenly(overrides))
    return result.success
      ? []
      : result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`)
  }
  const typed = getTypedExpenseSchema(getCurrency('INR'))

  it.each(['10000000', '-10000000', '0.01'])('lets %s be typed', (amount) => {
    expect(problems(typed, { amount })).toEqual([])
  })

  it.each(['10000000.01', '-10000001', '999999999', '99999999999'])(
    'refuses %s in the form already',
    (amount) => {
      expect(problems(typed, { amount })).toEqual(['amount: amountTenMillion'])
    },
  )

  it('takes the decimals of each currency into account', () => {
    const yen = getTypedExpenseSchema(getCurrency('JPY'))
    expect(problems(yen, { amount: '20000000' })).toEqual([])
    expect(
      problems(yen, { originalAmount: '20000000', originalCurrency: 'EUR' }),
    ).toEqual(['originalAmount: amountTenMillion'])
  })

  it('refuses shares that are too large, or rounded to zero', () => {
    const paidFor = ['99999999', '0.001'].map((shares, i) => ({
      participant: `p${i}`,
      shares,
    }))
    expect(problems(typed, { splitMode: 'BY_SHARES', paidFor })).toEqual([
      'paidFor.0.shares: invalidNumber',
      'paidFor.1.shares: noZeroShares',
    ])
  })

  it.each([
    ['a fraction of a cent', { amount: 10.5 }, 'amount: invalidNumber'],
    ['too low an amount', { amount: -3e9 }, 'amount: amountTenMillion'],
    ['a null character', { title: 'a\0b' }, 'title: invalidText'],
    [
      'the same participant twice',
      { paidFor: [1, 2].map(() => ({ participant: 'a', shares: 100 })) },
      'paidFor: duplicateParticipant',
    ],
  ])('does not save %s', (_, overrides, problem) => {
    expect(problems(savedExpenseSchema, { amount: 100, ...overrides })).toEqual(
      [problem],
    )
  })

  it('saves amounts and shares in minor units', () => {
    const paidFor = [
      { participant: 'a', shares: 100 },
      { participant: 'b', shares: 250 },
    ]
    expect(problems(savedExpenseSchema, { amount: -1050, paidFor })).toEqual([])
  })
})
