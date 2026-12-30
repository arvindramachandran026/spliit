import { Page } from '@playwright/test'
import {
  createGroup,
  expenseCard,
  EXPENSES_URL,
  openExpense,
  openTab,
  reimbursementRow,
  seedExpenses,
  uniqueSuffix,
} from './app'
import { expect, test } from './fixtures'
import { fieldByLabel, fillStable, selectRadixOption, setChecked } from './ui'

const PICKED = 'Picked from the title. Tap to change.'
const NOT_PICKED = 'Select the expense category.'

const GROCERIES = 9
const TAXI = 35

const title = (page: Page) => page.locator('input[name="title"]')
const category = (page: Page) =>
  fieldByLabel(page, 'Category').getByRole('combobox')
const status = (page: Page) =>
  fieldByLabel(page, 'Category').getByRole('status')

async function newGroup(page: Page): Promise<string> {
  return createGroup(page, {
    name: `E2E Suggestion ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob'],
  })
}

async function openForm(page: Page, groupId: string, query = '') {
  await page.goto(`/groups/${groupId}/expenses/create${query}`)
  await expect(
    page.getByRole('button', { name: 'Create', exact: true }),
  ).toBeVisible({ timeout: 30_000 })
}

/** Counts the lookups, which are only told apart by their URL. */
function countLookups(page: Page) {
  const lookups: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('suggestCategory')) lookups.push(request.url())
  })
  return lookups
}

/** Types a title and waits for the response to its lookup to be handled. */
async function typeTitle(page: Page, value: string) {
  const response = page.waitForResponse(
    (response) =>
      response.url().includes('suggestCategory') &&
      decodeURIComponent(response.url()).includes(JSON.stringify(value)),
  )
  await fillStable(title(page), value)
  await (await response).finished()
}

async function expectPicked(page: Page, name: string) {
  await expect(category(page)).toHaveText(name)
  await expect(category(page)).toHaveAccessibleDescription(PICKED)
  await expect(status(page)).toHaveText(`${name}. ${PICKED}`)
}

async function expectNotPicked(page: Page, name: string) {
  await expect(category(page)).toHaveText(name)
  await expect(category(page)).toHaveAccessibleDescription(NOT_PICKED)
}

async function save(page: Page) {
  await fillStable(page.locator('input[name="amount"]'), '30')
  await selectRadixOption(page, page.getByTestId('paid-by'), 'Alice')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await page.waitForURL(EXPENSES_URL, { timeout: 30_000 })
}

async function expectSaved(page: Page, expense: string, name: string) {
  await openExpense(page, expense)
  await expect(title(page)).toHaveValue(expense)
  await expect(category(page)).toHaveText(name)
}

test('picks a category from a keyword in the title, and saves it', async ({
  page,
}) => {
  const groupId = await newGroup(page)
  await openForm(page, groupId)
  await expectNotPicked(page, 'General')
  await expect(status(page)).toHaveText('')

  const position = async () =>
    (await page.locator('input[name="amount"]').boundingBox())!.y
  const before = await position()

  // Without leaving the field, which keeps the focus.
  await typeTitle(page, 'Uber to airport')
  await expectPicked(page, 'Taxi')
  await expect(title(page)).toBeFocused()
  expect(await position()).toBe(before)

  await save(page)
  await expectSaved(page, 'Uber to airport', 'Taxi')
})

test('prefers what the group chose before to a keyword', async ({ page }) => {
  const otherId = await newGroup(page)
  const groupId = await newGroup(page)
  await seedExpenses(page, groupId, [
    {
      title: 'Swiggy 1',
      amount: 1_000,
      date: '2026-12-01',
      category: GROCERIES,
    },
    // Says nothing: General is what an expense has by default.
    { title: 'Uber', amount: 1_000, date: '2026-12-02' },
    {
      title: 'Zomato',
      amount: 1_000,
      date: '2026-12-02',
      category: TAXI,
      isReimbursement: true,
    },
  ])

  await openForm(page, groupId)
  await typeTitle(page, 'swiggy')
  await expectPicked(page, 'Groceries')
  await typeTitle(page, 'Uber')
  await expectPicked(page, 'Taxi')
  await typeTitle(page, 'Zomato')
  await expectPicked(page, 'Dining Out')

  await openForm(page, otherId)
  await typeTitle(page, 'swiggy')
  await expectPicked(page, 'Dining Out')
})

test('goes back to General when nothing suits the title', async ({ page }) => {
  await openForm(page, await newGroup(page))

  await typeTitle(page, 'Taxi')
  await expectPicked(page, 'Taxi')
  await typeTitle(page, 'Taxidermy')
  await expectNotPicked(page, 'General')
  await expect(status(page)).toHaveText('General')

  await typeTitle(page, 'Dinner')
  await expectPicked(page, 'Dining Out')
  await fillStable(title(page), '')
  await expectNotPicked(page, 'General')

  await fillStable(title(page), 'Taxidermy')
  await save(page)
  await expectSaved(page, 'Taxidermy', 'General')
})

test('keeps the category the user picked', async ({ page }) => {
  await openForm(page, await newGroup(page))
  await typeTitle(page, 'Taxi')
  await expectPicked(page, 'Taxi')

  await selectRadixOption(page, category(page), 'Parking')
  await expectNotPicked(page, 'Parking')

  const lookups = countLookups(page)
  await fillStable(title(page), 'Dinner')
  await title(page).blur()
  await page.waitForTimeout(1_000)
  expect(lookups).toEqual([])
  await expectNotPicked(page, 'Parking')

  await save(page)
  await expectSaved(page, 'Dinner', 'Parking')
})

for (const name of ['General', 'Taxi']) {
  test(`keeps ${name} when the user picks it over a suggestion`, async ({
    page,
  }) => {
    await openForm(page, await newGroup(page))
    await typeTitle(page, 'Taxi')
    await expectPicked(page, 'Taxi')

    // Taxi is already selected: picking it again makes it the user's choice.
    await selectRadixOption(page, category(page), name)
    await expectNotPicked(page, name)

    const lookups = countLookups(page)
    await fillStable(title(page), 'Dinner')
    await title(page).blur()
    await page.waitForTimeout(1_000)
    expect(lookups).toEqual([])
    await expectNotPicked(page, name)

    await save(page)
    await expectSaved(page, 'Dinner', name)
  })
}

test('leaves the category alone when editing', async ({ page }) => {
  const groupId = await newGroup(page)
  await seedExpenses(page, groupId, [
    { title: 'Stuff', amount: 1_000, date: '2026-12-01' },
  ])
  const lookups = countLookups(page)

  await page.goto(`/groups/${groupId}/expenses`)
  await openExpense(page, 'Stuff')
  await expect(title(page)).toHaveValue('Stuff')
  await fillStable(title(page), 'Taxi')
  await title(page).blur()
  await page.waitForTimeout(1_000)
  await expectNotPicked(page, 'General')

  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.waitForURL(EXPENSES_URL, { timeout: 30_000 })
  await expectSaved(page, 'Taxi', 'General')
  expect(lookups).toEqual([])
})

test('leaves the category of a repayment alone', async ({ page }) => {
  const groupId = await newGroup(page)
  await seedExpenses(page, groupId, [
    { title: 'Villa', amount: 1_000, date: '2026-12-01' },
  ])
  const lookups = countLookups(page)

  await page.goto(`/groups/${groupId}/balances`)
  await reimbursementRow(page, 'Bob', 'Alice')
    .getByRole('link', { name: 'Mark as paid' })
    .click()
  await page.waitForURL(/\/expenses\/create\?.*reimbursement=yes/, {
    timeout: 30_000,
  })
  await expect(title(page)).toHaveValue('Reimbursement')
  await fillStable(title(page), 'Taxi')
  await title(page).blur()
  await page.waitForTimeout(1_000)
  await expectNotPicked(page, 'Payment')

  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await page.waitForURL(EXPENSES_URL, { timeout: 30_000 })
  await expectSaved(page, 'Taxi', 'Payment')
  expect(lookups).toEqual([])
})

test('picks nothing for an expense marked as a reimbursement', async ({
  page,
}) => {
  await openForm(page, await newGroup(page))
  const reimbursement = page.getByRole('checkbox', {
    name: 'This is a reimbursement',
  })

  await typeTitle(page, 'Taxi')
  await expectPicked(page, 'Taxi')
  await setChecked(reimbursement, true)
  await expectNotPicked(page, 'General')
  await setChecked(reimbursement, false)
  await expectPicked(page, 'Taxi')
})

test('only looks up a title from the URL without a category', async ({
  page,
}) => {
  const groupId = await newGroup(page)
  await openForm(page, groupId, '?title=Taxi&amount=30')
  await expectPicked(page, 'Taxi')

  // What scanning a receipt opens
  const lookups = countLookups(page)
  await openForm(page, groupId, '?title=Taxi&amount=30&categoryId=9')
  await fillStable(title(page), 'Dinner')
  await title(page).blur()
  await page.waitForTimeout(1_000)
  await expectNotPicked(page, 'Groceries')
  expect(lookups).toEqual([])
})

test('ignores the response for a title that has changed', async ({ page }) => {
  await openForm(page, await newGroup(page))

  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  await page.route(/suggestCategory.*Taxi/, async (route) => {
    await released
    await route.continue()
  })

  const slow = page.waitForRequest(/suggestCategory.*Taxi/)
  await fillStable(title(page), 'Taxi')
  await slow
  await typeTitle(page, 'Dinner')
  await expectPicked(page, 'Dining Out')

  const late = page.waitForResponse(/suggestCategory.*Taxi/)
  release()
  await (await late).finished()
  await page.waitForTimeout(500)
  await expectPicked(page, 'Dining Out')
})

test('saves without waiting for a slow lookup', async ({ page }) => {
  await openForm(page, await newGroup(page))
  await page.route(/suggestCategory/, () => {
    // Never answered
  })

  const lookup = page.waitForRequest(/suggestCategory/)
  await fillStable(title(page), 'Taxi')
  await lookup
  await expectNotPicked(page, 'General')
  await save(page)
  await expect(expenseCard(page, 'Taxi')).toBeVisible()
  await expectSaved(page, 'Taxi', 'General')
})

test('keeps the category while saving, and looks it up again after an error', async ({
  page,
}) => {
  await openForm(page, await newGroup(page))
  await page.route(/suggestCategory/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 500))
    await route.continue()
  })

  // Invalid without an amount: the form stays open, and gets its category.
  await fillStable(title(page), 'Taxi')
  await title(page).press('Enter')
  await expectPicked(page, 'Taxi')

  // Saving interrupts the lookup, and what is shown is what is saved. The
  // category of the previous title is not kept for the new one.
  await fillStable(page.locator('input[name="amount"]'), '30')
  await selectRadixOption(page, page.getByTestId('paid-by'), 'Alice')
  // The select takes the focus back as it closes, which must not be after the
  // title gets it: Enter would open the select again.
  await expect(page.getByTestId('paid-by')).toBeFocused()
  let shown = ''
  await page.route(/groups\.expenses\.create/, async (route) => {
    await page.waitForTimeout(1_500)
    shown = await category(page).innerText()
    await route.continue()
  })
  await fillStable(title(page), 'Dinner')
  await title(page).press('Enter')
  await page.waitForURL(EXPENSES_URL, { timeout: 30_000 })
  expect(shown).toBe('General')
  await expectSaved(page, 'Dinner', 'General')
})

test('stays silent when the lookup fails', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await openForm(page, await newGroup(page))
  await page.route(/suggestCategory/, (route) =>
    route.fulfill({ status: 500, body: 'Internal Server Error' }),
  )

  await typeTitle(page, 'Taxi')
  await page.waitForTimeout(500)
  await expectNotPicked(page, 'General')
  await expect(page.getByText(/error|failed/i)).toHaveCount(0)

  await save(page)
  await openTab(page, 'Expenses')
  await expectSaved(page, 'Taxi', 'General')
  expect(errors).toEqual([])
})
