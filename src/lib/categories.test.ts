import {
  getCategoryHoverLabel,
  getCategoryLabel as getChartCategoryLabel,
} from '@/app/groups/[groupId]/stats/monthly-spending/category-utils'
import messages from '../../messages/en-US.json'
import {
  categoryNameSchema,
  getCategoryLabel,
  getCategoryNameKey,
  getGroupingLabel,
  getIsolatedCategoryLabel,
} from './categories'
import { builtInCategories } from './category-keywords'
import { getCurrency } from './currency'
import { applyMonthlySpendingView } from './monthly-spending'
import { formatCategoryForAIPrompt } from './utils'

/** Finds messages like next-intl does, dots included, or throws. */
const t = (key: string): string => {
  const message = key
    .split('.')
    .reduce<any>((parent, part) => parent?.[part], messages.Categories)
  if (typeof message !== 'string') throw new Error(`Missing message: ${key}`)
  return message
}

const ODD_NAMES = [
  'Bus.Train',
  'a.b.c',
  'heading',
  '{name}',
  '{',
  '<b>Bold</b>',
  '=SUM(A1)',
  '"Quoted" ’n’ \\',
  'constructor',
  '100% #1',
  'معبد',
  '🛕',
]

describe('categoryNameSchema', () => {
  it.each([
    ['Temple', 'Temple'],
    ['  Temple \t  visit\n', 'Temple visit'],
    ['x'.repeat(50), 'x'.repeat(50)],
    [` ${'x'.repeat(50)} `, 'x'.repeat(50)],
    ['🛕'.repeat(50), '🛕'.repeat(50)],
    ['👨‍👩‍👧', '👨‍👩‍👧'],
    ...ODD_NAMES.map((name) => [name, name]),
  ])('accepts %j as %j', (name, parsed) => {
    expect(categoryNameSchema.parse(name)).toBe(parsed)
  })

  it.each([
    '',
    '   ',
    '\n',
    'x'.repeat(51),
    '🛕'.repeat(51),
    'x'.repeat(100_000),
    'Tem\u0000ple',
    'Tem\u001bple',
    'Tem\u0086ple',
    'Tem\u202eple',
    'Tem\u2069ple',
    '\u200b',
    '\ud83d',
    42,
    null,
  ])('rejects %j', (name) => {
    expect(categoryNameSchema.safeParse(name).success).toBe(false)
  })
})

describe('getCategoryNameKey', () => {
  it('ignores case, accents and spacing, but nothing else', () => {
    expect(getCategoryNameKey(' CAFÉ  noir')).toBe(
      getCategoryNameKey('cafe noir'),
    )
    expect(getCategoryNameKey('Cafe\u0301')).toBe(getCategoryNameKey('Café'))
    expect(getCategoryNameKey('Temple')).not.toBe(getCategoryNameKey('Temples'))
    expect(getCategoryNameKey('A.B')).not.toBe(getCategoryNameKey('AB'))
    expect(getCategoryNameKey('दूध')).not.toBe(getCategoryNameKey('दध'))
  })
})

describe('labels', () => {
  it('translates the built-in categories', () => {
    for (const [, grouping, name] of builtInCategories) {
      expect(getCategoryLabel({ grouping, name }, t)).toBe(name)
      expect(getIsolatedCategoryLabel({ grouping, name }, t)).toBe(name)
      expect(getGroupingLabel(grouping, t)).toBe(grouping)
    }
  })

  it.each(ODD_NAMES)('shows %j as it was typed', (name) => {
    const category = { grouping: 'Custom', name }
    expect(getCategoryLabel(category, t)).toBe(name)
    expect(getIsolatedCategoryLabel(category, t)).toBe(`\u2068${name}\u2069`)
    expect(getChartCategoryLabel(category, 'category', t)).toBe(
      `\u2068${name}\u2069`,
    )
    expect(
      getCategoryHoverLabel({
        amount: 1000,
        categoryLabel: getChartCategoryLabel(category, 'category', t),
        currency: getCurrency('USD'),
        locale: 'en-US',
        month: { year: 2026, month: 11 } as never,
        roundAmounts: false,
        share: 0.5,
      }),
    ).toContain(name)
  })

  it('has a heading for the ones groups added', () => {
    expect(getGroupingLabel('Custom', t)).toBe('Added by this group')
    expect(
      getChartCategoryLabel(
        { grouping: 'Custom', name: 'x' },
        'categoryGroup',
        t,
      ),
    ).toBe('Added by this group')
  })

  it('gathers them all in the charts by group of categories', () => {
    const category = (id: number, name: string) => ({
      key: String(id),
      categoryId: id,
      grouping: 'Custom',
      name,
      amount: 10,
      expenseAmount: 10,
      incomeAmount: 0,
    })
    const month = {
      key: '2026-12',
      year: 2026,
      month: 11,
      amount: 20,
      expenseAmount: 20,
      incomeAmount: 0,
      categories: [category(1000, 'Temple'), category(1001, 'a.b')],
    }
    const view = applyMonthlySpendingView(
      { months: [month], categories: month.categories, maxExpenseAmount: 20 },
      { grouping: 'categoryGroup' },
    )
    expect(view.categories).toMatchObject([
      { key: 'Custom', grouping: 'Custom', expenseAmount: 20 },
    ])
  })
})

describe('formatCategoryForAIPrompt', () => {
  it('leaves the built-in ones as they were, and escapes quotes', () => {
    expect(
      formatCategoryForAIPrompt({
        id: 41,
        grouping: 'Utilities',
        name: 'TV/Phone/Internet',
      }),
    ).toBe('"Utilities/TV/Phone/Internet" (ID: 41)')
    expect(
      formatCategoryForAIPrompt({ id: 1000, grouping: 'Custom', name: 'a"b' }),
    ).toBe('"Custom/a\\"b" (ID: 1000)')
  })
})
