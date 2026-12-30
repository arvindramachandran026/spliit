import { Page } from '@playwright/test'
import {
  createGroup,
  expenseCard,
  expenseMonth,
  EXPENSES_URL,
  seedExpenses,
  uniqueSuffix,
} from './app'
import { expect, test } from './fixtures'
import { fillStable, money } from './ui'

// Which month is open depends on the day, so the browser is given one.
test.beforeEach(({ page }) =>
  page.clock.install({ time: new Date('2026-12-30T12:00:00Z') }),
)

const newGroup = (page: Page) =>
  createGroup(page, {
    name: `E2E Amounts ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob'],
  })

const search = (page: Page) => page.getByPlaceholder('Search by name or amount')
const closest = (page: Page) => page.getByTestId('closest-expenses')
const textMatches = (page: Page) => page.getByTestId('text-matches')
const cards = 'expense-card'

test('finds the closest amounts, then the names and notes', async ({
  page,
}) => {
  // An exact match that must stay in its own group.
  const otherGroupId = await newGroup(page)
  await seedExpenses(page, otherGroupId, [
    { title: 'Elsewhere', amount: 50_000, date: '2026-12-30' },
  ])
  const groupId = await newGroup(page)
  await seedExpenses(page, groupId, [
    { title: 'Room 500 deposit', amount: 800_000, date: '2026-12-01' },
    { title: 'Petrol', amount: 47_500, date: '2026-12-03' },
    { title: 'Birthday cake', amount: 50_000, date: '2026-12-12' },
    // In a month that is closed.
    { title: 'Old lamp', amount: 50_000, date: '2025-10-05' },
    { title: 'Movie snacks', amount: 51_000, date: '2026-12-27' },
    // As far as the snacks, but older.
    {
      title: 'Refund',
      amount: -49_000,
      date: '2026-11-20',
      notes: 'Order 1500',
    },
    {
      title: 'Payback',
      amount: 50_100,
      date: '2026-12-29',
      isReimbursement: true,
    },
  ])
  await page.goto(`/groups/${groupId}/expenses`)
  await expect(expenseCard(page, 'Petrol')).toBeVisible()
  const november = expenseMonth(page, '2026-11').getByRole('button')
  await november.click()
  await expect(expenseCard(page, 'Refund')).toBeVisible()
  // The date is on the day headings, not on the cards.
  await expect(expenseCard(page, 'Refund')).not.toContainText('Nov')

  await search(page).fill('500')
  await expect(closest(page).getByRole('heading', { level: 4 })).toHaveText(
    `Closest to ${money(500)}`,
  )
  await expect(closest(page)).toContainText('Nearest first')
  const nearest = closest(page).getByTestId(cards)
  await expect(nearest).toHaveCount(7)
  for (const [i, [title, date, difference]] of [
    ['Birthday cake', 'Dec 12, 2026', 'Exact match'],
    ['Old lamp', 'Oct 5, 2025', 'Exact match'],
    ['Payback', 'Dec 29, 2026', `${money(1)} more`],
    ['Movie snacks', 'Dec 27, 2026', `${money(10)} more`],
    ['Refund', 'Nov 20, 2026', `${money(10)} less`],
    ['Petrol', 'Dec 3, 2026', `${money(25)} less`],
    ['Room 500 deposit', 'Dec 1, 2026', `${money(7_500)} more`],
  ].entries()) {
    await expect(nearest.nth(i)).toContainText(title)
    await expect(nearest.nth(i)).toContainText(`${date} · `)
    await expect(nearest.nth(i)).toContainText(difference)
  }
  await expect(page.getByTestId(cards).getByText('Elsewhere')).toHaveCount(0)

  // The same expenses again, by date and without a difference.
  await expect(textMatches(page).getByRole('heading')).toHaveText([
    'Name or notes contain “500”',
    'December 2026',
    'Tue 1',
    'November 2026',
    'Fri 20',
  ])
  for (const level of [4, 5, 6])
    await expect(textMatches(page).getByRole('heading', { level })).toHaveCount(
      level === 4 ? 1 : 2,
    )
  await expect(textMatches(page).getByTestId(cards)).toContainText([
    'Room 500 deposit',
    'Refund',
  ])
  await expect(textMatches(page)).not.toContainText(/more|less|Exact match/)

  // An income is exactly its amount, whatever its sign.
  await search(page).fill('$490.00')
  await expect(nearest.first()).toContainText('Refund')
  await expect(nearest.first()).toContainText(money(-490))
  await expect(nearest.first()).toContainText('Exact match')
  // No name nor note has that.
  await expect(textMatches(page)).toHaveCount(0)

  // A text with a number in it is only a text.
  await search(page).fill('Room 500')
  await expect(closest(page)).toHaveCount(0)
  await expect(page.getByTestId(cards)).toHaveCount(1)
  await expect(expenseCard(page, 'Room 500 deposit')).not.toContainText('2026')
  await expect(
    page.getByTestId('expense-month').getByRole('heading', { level: 4 }),
  ).toHaveText('December 2026')

  // The months are back as they were.
  await search(page).fill('')
  await expect(november).toHaveAttribute('aria-expanded', 'true')
  await expect(expenseCard(page, 'Refund')).toBeVisible()
  await expect(
    expenseMonth(page, '2025-10').getByRole('button'),
  ).toHaveAttribute('aria-expanded', 'false')
})

test('says when nothing matches, unlike when there is nothing', async ({
  page,
}) => {
  const groupId = await newGroup(page)
  await expect(page.getByText(/contain any expense yet/)).toBeVisible()
  for (const text of ['pizza', '500']) {
    await search(page).fill(text)
    await expect(page.getByTestId('expense-month')).toHaveCount(0)
    await expect(page.getByText(/contain any expense yet/)).toBeVisible()
  }

  await seedExpenses(page, groupId, [
    { title: 'Dinner', amount: 1_200, date: '2026-12-30' },
  ])
  await page.goto(`/groups/${groupId}/expenses`)
  await expect(expenseCard(page, 'Dinner')).toBeVisible()
  // No amount can be zero, nor that large.
  for (const text of ['pizza', '0', '99999999999999999999']) {
    await search(page).fill(text)
    await expect(page.getByText(`No expense matches “${text}”.`)).toBeVisible()
    await expect(page.getByText(/contain any expense yet/)).toHaveCount(0)
    await expect(page.getByTestId(cards)).toHaveCount(0)
  }
})

test('shows the 10 closest, up to date after an edit', async ({ page }) => {
  const groupId = await newGroup(page)
  await seedExpenses(
    page,
    groupId,
    Array.from({ length: 12 }, (_, i) => ({
      title: `Item ${i + 1}.`,
      amount: 1_000 + i * 100,
      date: '2026-12-30',
    })),
  )
  await page.goto(`/groups/${groupId}/expenses`)
  await expect(expenseCard(page, 'Item 1.')).toBeVisible()
  await search(page).fill('10')
  const nearest = closest(page).getByTestId(cards)
  await expect(nearest).toContainText(
    Array.from({ length: 10 }, (_, i) => `Item ${i + 1}.`),
  )
  await expect(nearest).toHaveCount(10)

  await nearest.first().click()
  await page.waitForURL(/\/edit$/)
  await fillStable(page.locator('input[name="amount"]'), '15.50')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.waitForURL(EXPENSES_URL)
  await expect(expenseCard(page, 'Item 1.')).toContainText(money(15.5))
  await search(page).fill('10')
  await expect(nearest.first()).toContainText('Item 2.')
  await expect(nearest).toContainText([`${money(1)} more`])
  await expect(nearest.filter({ hasText: 'Item 1.' })).toContainText(
    `${money(5.5)} more`,
  )
})
