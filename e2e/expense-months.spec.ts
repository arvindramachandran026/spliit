import { Page } from '@playwright/test'
import {
  createGroup,
  expenseCard,
  expenseMonth,
  EXPENSES_URL,
  openTab,
  seedExpenses,
  uniqueSuffix,
} from './app'
import { expect, test } from './fixtures'
import { cardByTitle, fillStable, money } from './ui'

// The list depends on the day it is looked at, so the browser is given one.
const NOW = '2026-12-30T12:00:00Z'

test.beforeEach(({ page }) => page.clock.install({ time: new Date(NOW) }))

const newGroup = (page: Page) =>
  createGroup(page, {
    name: `E2E Months ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob'],
  })

const monthButton = (page: Page, month: string) =>
  expenseMonth(page, month).getByRole('button')

const search = (page: Page) => page.getByPlaceholder('Search by name or amount')

/** Resolves to the months whose expenses have been requested, as they are. */
function recordRequestedMonths(page: Page): string[] {
  const months: string[] = []
  page.on('request', (request) => {
    if (!request.url().includes('groups.expenses.list')) return
    const input = decodeURIComponent(request.url())
    for (const [, month] of input.matchAll(/"month":"([^"]+)"/g))
      months.push(month)
  })
  return months
}

test('groups expenses by month and day, with the total of each month', async ({
  page,
}) => {
  const groupId = await newGroup(page)
  await seedExpenses(page, groupId, [
    { title: 'Cabin', amount: 12_000, date: '2026-10-31' },
    {
      title: 'Payback',
      amount: 700,
      date: '2026-09-15',
      isReimbursement: true,
    },
    // Adds up to more than a 32-bit integer holds.
    { title: 'Yacht one', amount: 1_000_000_000, date: '2026-11-30' },
    { title: 'Yacht two', amount: 1_000_000_000, date: '2026-11-30' },
    { title: 'Yacht three', amount: 1_000_000_000, date: '2026-11-30' },
    { title: 'First', amount: 1_000, date: '2026-12-01' },
    { title: 'Snacks', amount: 500, date: '2026-12-27' },
    { title: 'Groceries', amount: 3_400, date: '2026-12-29' },
    { title: 'Repaid', amount: 900, date: '2026-12-29', isReimbursement: true },
    { title: 'Refund', amount: -250, date: '2026-12-29' },
    { title: 'Dinner', amount: 1_200, date: '2026-12-30' },
  ])
  const requested = recordRequestedMonths(page)
  await page.goto(`/groups/${groupId}/expenses`)

  const months = page.getByTestId('expense-month')
  await expect(months.getByRole('button')).toHaveText([
    `December 2026${money(58.5)}`,
    `November 2026${money(30_000_000)}`,
    `October 2026${money(120)}`,
    // Only a reimbursement, which is not spending.
    `September 2026${money(0)}`,
  ])

  // Only the current month is open, and loaded.
  const december = expenseMonth(page, '2026-12')
  await expect(december.getByRole('heading', { level: 5 })).toHaveText([
    'Today, Wed 30',
    'Yesterday, Tue 29',
    'Sun 27',
    'Tue 1',
  ])
  await expect(
    december.getByTestId('expense-day').nth(1).getByTestId('expense-card'),
  ).toContainText(['Refund', 'Repaid', 'Groceries'])
  await expect(expenseCard(page, 'Dinner')).toContainText(money(12))
  await expect(expenseCard(page, 'Dinner')).not.toContainText('2026')
  await expect(page.getByTestId('expense-card')).toHaveCount(6)
  expect(new Set(requested)).toEqual(new Set(['2026-12']))

  // An older month opens and closes, by mouse and by keyboard.
  const october = monthButton(page, '2026-10')
  await expect(october).toHaveAttribute('aria-expanded', 'false')
  await october.click()
  await expect(october).toHaveAttribute('aria-expanded', 'true')
  await expect(
    expenseMonth(page, '2026-10').getByRole('heading', { level: 5 }),
  ).toHaveText('Sat 31')
  await expect(expenseCard(page, 'Cabin')).toBeVisible()
  await expect(
    page.locator(`[id="${await october.getAttribute('aria-controls')}"]`),
  ).toContainText('Cabin')
  await october.press('Enter')
  await expect(october).toHaveAttribute('aria-expanded', 'false')
  await expect(expenseCard(page, 'Cabin')).toHaveCount(0)
  expect(new Set(requested)).toEqual(new Set(['2026-12', '2026-10']))

  // The stats say the same of every month they show.
  await openTab(page, 'Stats')
  const overTime = cardByTitle(page, 'Spending over time')
  for (const [month, total] of [
    ['Dec 2026', 58.5],
    ['Nov 2026', 30_000_000],
    ['Oct 2026', 120],
  ] as const) {
    await expect(
      overTime.getByRole('button', { name: `Show expenses for ${month}` }),
    ).toContainText(money(total))
  }
})

test('remembers open and closed months while visiting an expense', async ({
  page,
}) => {
  const groupId = await newGroup(page)
  await seedExpenses(page, groupId, [
    { title: 'Museum', amount: 2_000, date: '2026-10-10' },
    { title: 'Dinner', amount: 1_200, date: '2026-12-30' },
  ])
  await page.goto(`/groups/${groupId}/expenses`)

  await expect(expenseCard(page, 'Dinner')).toBeVisible()
  await monthButton(page, '2026-12').click()
  await monthButton(page, '2026-10').click()
  await expect(expenseCard(page, 'Dinner')).toHaveCount(0)

  const expectRemembered = async () => {
    await expect(expenseCard(page, 'Museum')).toBeVisible()
    await expect(monthButton(page, '2026-10')).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await expect(monthButton(page, '2026-12')).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  }

  await expenseCard(page, 'Museum').click()
  await page.waitForURL(/\/edit$/)
  await page.goBack()
  await expectRemembered()
  await page.reload()
  await expectRemembered()

  // Saving a new amount comes back to the same months, with the new total.
  await expenseCard(page, 'Museum').click()
  await page.waitForURL(/\/edit$/)
  await fillStable(page.locator('input[name="amount"]'), '35')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.waitForURL(EXPENSES_URL)
  await expectRemembered()
  await expect(expenseCard(page, 'Museum')).toContainText(money(35))
  await expect(monthButton(page, '2026-10')).toContainText(money(35))

  // Deleting the last expense of a month takes the month away.
  await expenseCard(page, 'Museum').click()
  await page.waitForURL(/\/edit$/)
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await page.getByRole('button', { name: 'Yes', exact: true }).click()
  await page.waitForURL(EXPENSES_URL)
  await expect(expenseMonth(page, '2026-10')).toHaveCount(0)
  await expect(expenseMonth(page, '2026-12')).toHaveCount(1)
})

test('searches closed months too, then restores them', async ({ page }) => {
  const groupId = await newGroup(page)
  await seedExpenses(page, groupId, [
    { title: 'Taxi home', amount: 1_000, date: '2025-02-28' },
    { title: 'Taxi out', amount: 2_000, date: '2026-10-10' },
    { title: 'Museum', amount: 3_000, date: '2026-10-09' },
    { title: 'Dinner', amount: 4_000, date: '2026-12-30' },
  ])
  await page.goto(`/groups/${groupId}/expenses`)
  await expect(expenseCard(page, 'Dinner')).toBeVisible()
  await monthButton(page, '2026-12').click()
  await monthButton(page, '2026-10').click()
  await expect(expenseCard(page, 'Museum')).toBeVisible()

  await search(page).fill('taxi')
  await expect(page.getByTestId('expense-card')).toContainText([
    'Taxi out',
    'Taxi home',
  ])
  const months = page.getByTestId('expense-month')
  // The headings hold no total, and nothing to press.
  await expect(months.getByRole('heading', { level: 4 })).toHaveText([
    'October 2026',
    'February 2025',
  ])
  await expect(months.getByRole('button')).toHaveCount(0)
  await expect(months.getByRole('heading', { level: 5 })).toHaveText([
    'Sat 10',
    'Fri 28',
  ])

  await search(page).fill('')
  await expect(expenseCard(page, 'Museum')).toBeVisible()
  await expect(monthButton(page, '2026-12')).toHaveAttribute(
    'aria-expanded',
    'false',
  )
  await expect(monthButton(page, '2025-02')).toHaveAttribute(
    'aria-expanded',
    'false',
  )
})

test('loads a long month as it is scrolled', async ({ page }) => {
  const groupId = await newGroup(page)
  await seedExpenses(page, groupId, [
    { title: 'Older', amount: 100, date: '2026-10-01' },
    ...Array.from({ length: 45 }, (_, i) => ({
      title: `Item ${i + 1}.`,
      amount: 100,
      date: '2026-11-15',
    })),
    { title: 'Dinner', amount: 100, date: '2026-12-30' },
  ])
  await page.goto(`/groups/${groupId}/expenses`)

  const november = monthButton(page, '2026-11')
  // All 45, although none of them is loaded yet.
  await expect(november).toContainText(money(45))
  await november.click()
  await expect(expenseCard(page, 'Item 45.')).toBeVisible()
  await expect(expenseCard(page, 'Item')).toHaveCount(20)

  for (const count of [40, 45]) {
    await expenseCard(page, 'Item').last().scrollIntoViewIfNeeded()
    await page.mouse.wheel(0, 600)
    await expect(expenseCard(page, 'Item')).toHaveCount(count)
  }
  await expect(expenseCard(page, 'Item 1.')).toBeAttached()

  // The heading stays in reach, and closing from down there returns to it.
  await expenseCard(page, 'Item 10.').scrollIntoViewIfNeeded()
  await expect(november).toBeInViewport()
  await november.click()
  await expect(expenseCard(page, 'Item')).toHaveCount(0)
  await expect(november).toBeInViewport()
  await expect(monthButton(page, '2026-10')).toBeInViewport()
})

test('keeps future months closed unless there is nothing else', async ({
  page,
}) => {
  const groupId = await newGroup(page)
  await seedExpenses(page, groupId, [
    { title: 'Flights', amount: 5_000, date: '2027-03-01' },
    { title: 'Deposit', amount: 6_000, date: '2027-01-01' },
  ])
  await page.goto(`/groups/${groupId}/expenses`)

  // The nearest one opens when they are all in the future.
  await expect(expenseCard(page, 'Deposit')).toBeVisible()
  await expect(expenseCard(page, 'Flights')).toHaveCount(0)

  await seedExpenses(page, groupId, [
    { title: 'Old trip', amount: 7_000, date: '2026-08-31' },
  ])
  await page.reload()
  await expect(expenseCard(page, 'Old trip')).toBeVisible()
  await expect(page.getByTestId('expense-card')).toHaveCount(1)
  await expect(
    page.getByTestId('expense-month').getByRole('button'),
  ).toContainText(['March 2027', 'January 2027', 'August 2026'])
})

test.describe('west of UTC', () => {
  test.use({ timezoneId: 'America/Los_Angeles' })

  test('keeps the first of a month in its month', async ({ page }) => {
    // Still 31 December there, but already January in UTC.
    await page.clock.setSystemTime(new Date('2027-01-01T03:00:00Z'))
    const groupId = await newGroup(page)
    await seedExpenses(page, groupId, [
      { title: 'New year', amount: 100, date: '2027-01-01' },
      { title: 'Eve', amount: 100, date: '2026-12-31' },
      { title: 'First', amount: 100, date: '2026-12-01' },
    ])
    await page.goto(`/groups/${groupId}/expenses`)

    await expect(expenseCard(page, 'First')).toBeVisible()
    await expect(
      expenseMonth(page, '2026-12').getByRole('heading', { level: 5 }),
    ).toHaveText(['Today, Thu 31', 'Tue 1'])
    await expect(monthButton(page, '2027-01')).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })
})
