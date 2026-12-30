import { Page } from '@playwright/test'
import { addExpense, createGroup, openExpense, uniqueSuffix } from './app'
import { expect, test } from './fixtures'

const tab = (page: Page, name: string) =>
  page.getByRole('tab', { name, exact: true })

/** Holds back navigations to a tab, but not its prefetches. */
async function holdTab(page: Page, path: string) {
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  let requests = 0
  await page.route(
    (url) => url.pathname.endsWith(path) && url.searchParams.has('_rsc'),
    async (route) => {
      if (!route.request().headers()['next-router-prefetch']) {
        requests++
        await released
      }
      await route.continue()
    },
  )
  return { release, requests: () => requests }
}

test('a tab responds to the first tap while the server is slow', async ({
  page,
}) => {
  const name = `E2E Tabs ${uniqueSuffix()}`
  const groupId = await createGroup(page, {
    name,
    participants: ['Alice', 'Bob'],
  })
  const balances = await holdTab(page, `/groups/${groupId}/balances`)

  // A fresh load, so that every tab is prefetched from here.
  await page.goto(`/groups/${groupId}/expenses`)
  await expect(page.getByText(/doesn.t contain any expense yet/)).toBeVisible()
  await page.waitForLoadState('networkidle')

  await tab(page, 'Balances').click()
  await expect(tab(page, 'Balances')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('tab-loading')).toBeVisible()
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()

  await tab(page, 'Balances').click()
  await tab(page, 'Balances').click()
  expect(balances.requests()).toBe(1)

  balances.release()
  await expect(page.getByTestId('tab-loading')).toHaveCount(0)
  await expect(page).toHaveURL(/\/balances$/)

  // One history entry per tab opened, however often it was tapped.
  await page.goBack()
  await expect(page).toHaveURL(/\/expenses$/)
  await expect(tab(page, 'Expenses')).toHaveAttribute('aria-selected', 'true')
  await page.goForward()
  await expect(page).toHaveURL(/\/balances$/)
  await expect(tab(page, 'Balances')).toHaveAttribute('aria-selected', 'true')

  await page.getByRole('link', { name, exact: true }).click()
  await expect(page).toHaveURL(/\/expenses$/)
  await expect(tab(page, 'Expenses')).toHaveAttribute('aria-selected', 'true')
})

test('the latest of two tapped tabs wins', async ({ page }) => {
  const groupId = await createGroup(page, {
    name: `E2E Tabs ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob'],
  })
  const balances = await holdTab(page, `/groups/${groupId}/balances`)
  await page.goto(`/groups/${groupId}/expenses`)
  await expect(page.getByText(/doesn.t contain any expense yet/)).toBeVisible()

  await tab(page, 'Balances').click()
  await tab(page, 'Stats').click()
  await expect(page).toHaveURL(/\/stats$/)
  balances.release()

  await expect(page.getByTestId('tab-loading')).toHaveCount(0)
  await expect(page).toHaveURL(/\/stats$/)
  await expect(tab(page, 'Stats')).toHaveAttribute('aria-selected', 'true')
})

test('the expense form opens without the tab placeholder', async ({ page }) => {
  const groupId = await createGroup(page, {
    name: `E2E Tabs ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob'],
  })
  const create = await holdTab(page, `/groups/${groupId}/expenses/create`)
  await page.goto(`/groups/${groupId}/expenses`)

  await page.getByRole('link', { name: 'Create expense', exact: true }).click()
  await expect.poll(create.requests).toBe(1)
  await expect(page.getByTestId('tab-loading')).toHaveCount(0)
  create.release()

  await expect(
    page.getByRole('button', { name: 'Create', exact: true }),
  ).toBeVisible()
})

test('the Expenses tab leads back from an expense form to the list', async ({
  page,
}) => {
  const groupId = await createGroup(page, {
    name: `E2E Tabs ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob'],
  })
  await addExpense(page, groupId, {
    title: 'Museum',
    amount: '20',
    paidBy: 'Alice',
  })
  const historyLength = () => page.evaluate(() => window.history.length)
  const card = page.getByTestId('expense-card').filter({ hasText: 'Museum' })

  // By mouse, from the edit form.
  await openExpense(page, 'Museum')
  await expect(page.locator('input[name="title"]')).toHaveValue('Museum')
  let before = await historyLength()
  await tab(page, 'Expenses').click()
  await expect(page).toHaveURL(/\/expenses$/)
  await expect(card).toBeVisible()
  expect(await historyLength()).toBe(before + 1)

  // On the list itself there is nowhere to go.
  await tab(page, 'Expenses').click()
  await tab(page, 'Expenses').press('Enter')
  await expect(card).toBeVisible()
  expect(await historyLength()).toBe(before + 1)

  // By keyboard, from the create form.
  await page.getByRole('link', { name: 'Create expense', exact: true }).click()
  await expect(page).toHaveURL(/\/expenses\/create$/)
  await expect(
    page.getByRole('button', { name: 'Create', exact: true }),
  ).toBeVisible()
  before = await historyLength()
  await tab(page, 'Expenses').press('Enter')
  await expect(page).toHaveURL(/\/expenses$/)
  await expect(card).toBeVisible()
  expect(await historyLength()).toBe(before + 1)

  // The other tabs still open from a form with a single tap.
  await page.goBack()
  await expect(page).toHaveURL(/\/expenses\/create$/)
  await tab(page, 'Balances').click()
  await expect(page).toHaveURL(/\/balances$/)
  await page.goBack()
  await expect(page).toHaveURL(/\/expenses\/create$/)
})

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true })

  test('one tap leads back from the expense form', async ({ page }) => {
    const groupId = await createGroup(page, {
      name: `E2E Tabs ${uniqueSuffix()}`,
      participants: ['Alice', 'Bob'],
    })
    await page.goto(`/groups/${groupId}/expenses/create`)
    await expect(
      page.getByRole('button', { name: 'Create', exact: true }),
    ).toBeVisible()
    const before = await page.evaluate(() => window.history.length)

    await tab(page, 'Expenses').tap()
    await expect(page).toHaveURL(/\/expenses$/)
    await tab(page, 'Balances').tap()
    await expect(page).toHaveURL(/\/balances$/)
    expect(await page.evaluate(() => window.history.length)).toBe(before + 2)
  })
})
