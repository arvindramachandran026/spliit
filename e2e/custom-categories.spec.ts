import { Browser, Page } from '@playwright/test'
import {
  createGroup,
  EXPENSES_URL,
  openExpense,
  openTab,
  seedExpenses,
  uniqueSuffix,
} from './app'
import { expect, test } from './fixtures'
import {
  cardByTitle,
  clickUntil,
  fieldByLabel,
  fillStable,
  money,
  selectRadixOption,
} from './ui'

const GROCERIES = 9
const TAXI = 35

type Category = { id: number; grouping: string; name: string }

const title = (page: Page) => page.locator('input[name="title"]')
const category = (page: Page) =>
  fieldByLabel(page, 'Category').getByRole('combobox')
const search = (page: Page) => page.getByPlaceholder('Search category...')
const addOption = (page: Page, name: string) =>
  page.getByRole('option', { name: `Add “${name}” for this group` })

async function newGroup(page: Page): Promise<string> {
  return createGroup(page, {
    name: `E2E Own Category ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob'],
  })
}

async function openForm(page: Page, groupId: string) {
  await page.goto(`/groups/${groupId}/expenses/create`)
  await expect(
    page.getByRole('button', { name: 'Create', exact: true }),
  ).toBeVisible({ timeout: 30_000 })
}

/** Opens the category picker and searches it. */
async function searchCategory(page: Page, text: string) {
  await clickUntil(
    () => category(page).click(),
    () => expect(search(page)).toBeVisible({ timeout: 5_000 }),
  )
  await search(page).fill(text)
}

async function post(page: Page, procedure: string, json: unknown) {
  return page.request.post(`/api/trpc/${procedure}`, { data: { json } })
}

async function addCategory(
  page: Page,
  groupId: string,
  name: string,
): Promise<Category> {
  const response = await post(page, 'categories.create', { groupId, name })
  expect(response.ok(), await response.text()).toBe(true)
  return (await response.json()).result.data.json.category
}

async function listCategories(
  page: Page,
  groupId?: string,
): Promise<Category[]> {
  const query = groupId
    ? `?input=${encodeURIComponent(JSON.stringify({ json: { groupId } }))}`
    : ''
  const response = await page.request.get(`/api/trpc/categories.list${query}`)
  return (await response.json()).result.data.json.categories
}

/** Someone else, with nothing in common with `page` but the server. */
async function openOtherBrowser(browser: Browser, baseURL: string) {
  const context = await browser.newContext({ baseURL })
  await context.addCookies([
    { name: 'NEXT_LOCALE', value: 'en-US', url: baseURL },
  ])
  await context.addInitScript(() =>
    window.localStorage.setItem('newGroup-activeUser', 'None'),
  )
  return context.newPage()
}

test('adds a category from the form of a new expense, with the keyboard', async ({
  page,
  browser,
  baseURL,
}) => {
  const groupId = await newGroup(page)
  const otherId = await newGroup(page)
  await openForm(page, groupId)
  await fillStable(title(page), 'Morning visit')
  await fillStable(page.locator('input[name="amount"]'), '30')

  await searchCategory(page, '  Temple ')
  await expect(page.getByText('No category found.')).toBeVisible()
  await expect(addOption(page, 'Temple')).toBeVisible()
  await expect(
    page.getByText(/Everyone in E2E Own Category \w+ can then choose Temple\./),
  ).toBeVisible()
  await search(page).press('Enter')

  await expect(search(page)).toBeHidden()
  await expect(category(page)).toHaveText('Temple')
  await expect(title(page)).toHaveValue('Morning visit')

  // It was picked by hand, so the title no longer changes it.
  await fillStable(title(page), 'Taxi')
  await title(page).blur()
  await page.waitForTimeout(1_000)
  await expect(category(page)).toHaveText('Temple')

  await selectRadixOption(page, page.getByTestId('paid-by'), 'Alice')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await page.waitForURL(EXPENSES_URL, { timeout: 30_000 })
  await openExpense(page, 'Taxi')
  await expect(category(page)).toHaveText('Temple')

  // Someone else in the group can choose it, once.
  const other = await openOtherBrowser(browser, baseURL!)
  await openForm(other, groupId)
  await searchCategory(other, 'temple')
  await expect(other.getByRole('option')).toHaveText(['Temple'])
  await other.getByRole('option', { name: 'Temple' }).click()
  await expect(category(other)).toHaveText('Temple')

  // Another group does not see it, even in the same browser.
  await openForm(other, otherId)
  await searchCategory(other, 'temple')
  await expect(other.getByRole('option')).toHaveText([
    'Add “temple” for this group',
  ])
  await other.context().close()

  const names = async (id?: string) =>
    (await listCategories(page, id)).map(({ name }) => name)
  expect(await names(groupId)).toContain('Temple')
  expect(await names(otherId)).not.toContain('Temple')
  // What pages opened before the update still request.
  expect(await listCategories(page)).toHaveLength(44)
})

test('adds a category when editing an expense', async ({ page }) => {
  const groupId = await newGroup(page)
  await seedExpenses(page, groupId, [
    { title: 'Visit', amount: 1_000, date: '2026-12-01', category: TAXI },
  ])
  await page.goto(`/groups/${groupId}/expenses`)
  await openExpense(page, 'Visit')
  await expect(category(page)).toHaveText('Taxi')
  await fillStable(page.locator('textarea[name="notes"]'), 'Not saved yet')

  await searchCategory(page, 'Temple')
  await addOption(page, 'Temple').click()
  await expect(category(page)).toHaveText('Temple')
  await expect(page.locator('textarea[name="notes"]')).toHaveValue(
    'Not saved yet',
  )
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.waitForURL(EXPENSES_URL, { timeout: 30_000 })

  await openExpense(page, 'Visit')
  await expect(category(page)).toHaveText('Temple')

  // An expense that has one can be edited without touching the category.
  await fillStable(title(page), 'Visit again')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.waitForURL(EXPENSES_URL, { timeout: 30_000 })
  await openExpense(page, 'Visit again')
  await expect(category(page)).toHaveText('Temple')
})

test('offers to add only what no category is named like', async ({ page }) => {
  await openForm(page, await newGroup(page))

  for (const found of ['GROCERIES', 'groc', 'train', 'utilities']) {
    await searchCategory(page, found)
    await expect(page.getByRole('option').first()).toBeVisible()
    await expect(page.getByRole('option', { name: /^Add/ })).toHaveCount(0)
  }
  await searchCategory(page, 'x'.repeat(51))
  await expect(
    page.getByText('A category name can have up to 50 characters.'),
  ).toBeVisible()
  await expect(page.getByRole('option')).toHaveCount(0)

  // The search is loose, and finds "Entertainment": it comes first, so Enter
  // does not add anything by surprise.
  await searchCategory(page, 'te')
  await searchCategory(page, 'tea')
  await expect(page.getByRole('option').first()).not.toHaveText(/^Add/)
  await expect(page.getByRole('option').last()).toHaveText(
    'Add “tea” for this group',
  )
  await expect(page.getByRole('option', { selected: true })).toHaveCount(1)
  await expect(page.getByRole('option').first()).toHaveAttribute(
    'aria-selected',
    'true',
  )
  // The arrow keys reach it like any other option.
  await search(page).press('End')
  await expect(addOption(page, 'tea')).toHaveAttribute('aria-selected', 'true')
  await search(page).press('Enter')
  await expect(category(page)).toHaveText('tea')
})

test('adds a category once, and says when it cannot', async ({ page }) => {
  await openForm(page, await newGroup(page))
  await fillStable(title(page), 'Morning visit')
  let requests = 0
  let fail = true
  await page.route(/categories\.create/, async (route) => {
    requests++
    await new Promise((resolve) => setTimeout(resolve, 500))
    await (fail ? route.abort() : route.continue())
  })

  await searchCategory(page, 'Temple')
  await search(page).press('Enter')
  await search(page).press('Enter')
  await expect(addOption(page, 'Temple')).toHaveAttribute(
    'aria-disabled',
    'true',
  )
  await expect(page.getByRole('alert').first()).toHaveText(
    'The category could not be added. Please try again.',
  )
  expect(requests).toBe(1)
  await expect(search(page)).toHaveValue('Temple')
  await expect(title(page)).toHaveValue('Morning visit')

  fail = false
  await search(page).press('Enter')
  await expect(category(page)).toHaveText('Temple')
  expect(requests).toBe(2)
  await expect(title(page)).toHaveValue('Morning visit')
})

test('never has the same category twice', async ({ page }) => {
  const groupId = await newGroup(page)
  const otherId = await newGroup(page)

  const added = await Promise.all(
    ['Café', 'CAFÉ', 'cafe', ' Cafe ', 'café', 'CAFE'].map((name) =>
      addCategory(page, groupId, name),
    ),
  )
  expect(new Set(added.map(({ id }) => id)).size).toBe(1)
  expect(added[0].id).toBeGreaterThanOrEqual(1000)
  expect(await listCategories(page, groupId)).toHaveLength(45)

  expect((await addCategory(page, groupId, 'grocériés')).id).toBe(GROCERIES)
  expect((await addCategory(page, otherId, 'Café')).id).not.toBe(added[0].id)

  for (const name of ['', '  ', 'x'.repeat(51), 'Tem\u0007ple']) {
    const response = await post(page, 'categories.create', { groupId, name })
    expect(response.status(), name).toBe(400)
  }
  const response = await post(page, 'categories.create', {
    groupId: 'unknown',
    name: 'Temple',
  })
  expect(response.status()).toBe(404)
})

test('limits how many categories a group adds', async ({ page }) => {
  const groupId = await newGroup(page)
  for (let i = 0; i < 49; i++) await addCategory(page, groupId, `Number ${i}`)
  // Two at once for the last place
  const responses = await Promise.all(
    ['One', 'Other'].map((name) =>
      post(page, 'categories.create', { groupId, name }),
    ),
  )
  expect(responses.map((response) => response.status()).sort()).toEqual([
    200, 412,
  ])

  await openForm(page, groupId)
  await searchCategory(page, 'Temple')
  await addOption(page, 'Temple').click()
  await expect(page.getByRole('alert').first()).toHaveText(
    'This group already has 50 categories of its own, which is the limit.',
  )
  await search(page).fill('Number 48')
  await page.getByRole('option', { name: 'Number 48' }).click()
  await expect(category(page)).toHaveText('Number 48')
})

test('shows the name as typed in the stats and the exports', async ({
  page,
}) => {
  const name = '=Temple {a.b} <i>'
  const groupId = await newGroup(page)
  const { id } = await addCategory(page, groupId, name)
  await seedExpenses(page, groupId, [
    { title: 'Visit', amount: 4_000, date: '2026-12-01', category: id },
    { title: 'Ride', amount: 1_000, date: '2026-12-02', category: TAXI },
  ])
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })

  await page.goto(`/groups/${groupId}/expenses`)
  await openTab(page, 'Stats')
  const byCategory = cardByTitle(page, 'Spending by category')
  await expect(byCategory).toContainText(name)
  await expect(byCategory).toContainText(money(40))

  const monthly = page
    .getByRole('heading', { name: 'Monthly spending', exact: true })
    .locator('xpath=ancestor::div[.//section][1]')
  await expect(page.getByText('Added by this group')).toBeVisible()
  await selectRadixOption(
    page,
    page.getByRole('combobox', { name: 'Category grouping' }),
    'Detailed',
  )
  await expect(page.getByText('Added by this group')).toBeHidden()
  await expect(monthly).toContainText(name)
  await expect(page.locator('[title*="{a.b}"]').first()).toHaveAttribute(
    'title',
    /=Temple \{a\.b\} <i>.*\(80%\)/,
  )

  await byCategory.getByRole('button').first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading')).toHaveText(name)
  await expect(dialog).toContainText('Visit')
  await expect(dialog).not.toContainText('Ride')
  expect(errors).toEqual([])

  const csv = await page.request.get(`/groups/${groupId}/expenses/export/csv`)
  expect(await csv.text()).toContain(`"Visit","'${name}"`)
  const json = await page.request.get(`/groups/${groupId}/expenses/export/json`)
  const { expenses } = await json.json()
  expect(expenses[0].category).toEqual({ grouping: 'Custom', name })
  expect(expenses[1].category).toEqual({
    grouping: 'Transportation',
    name: 'Taxi',
  })
})

test('picks an added category from the title', async ({ page }) => {
  const groupId = await newGroup(page)
  const { id } = await addCategory(page, groupId, 'Temple')
  await seedExpenses(page, groupId, [
    { title: 'Prasad', amount: 1_000, date: '2026-12-01', category: id },
  ])
  const status = fieldByLabel(page, 'Category').getByRole('status')
  const picked = 'Temple. Picked from the title. Tap to change.'

  await openForm(page, groupId)
  await fillStable(title(page), 'Prasad 2')
  await expect(status).toHaveText(picked)
  await expect(category(page)).toHaveText('Temple')
  await fillStable(title(page), 'Taxi')
  await expect(category(page)).toHaveText('Taxi')
  await fillStable(title(page), 'Taxi to the temple')
  await expect(status).toHaveText(picked)

  // Added by someone else since this form was opened
  await addCategory(page, groupId, 'Ferry')
  await fillStable(title(page), 'Ferry')
  await expect(category(page)).toHaveText('Ferry')
})

test('rejects the category of another group', async ({ page }) => {
  const groupId = await newGroup(page)
  const { id } = await addCategory(page, await newGroup(page), 'Secret')

  await seedExpenses(page, groupId, [
    { title: 'Visit', amount: 1_000, date: '2026-12-01', category: TAXI },
  ])
  await expect(
    seedExpenses(page, groupId, [
      { title: 'Stolen', amount: 1_000, date: '2026-12-01', category: id },
    ]),
  ).rejects.toThrow(`Invalid category ID: ${id}`)

  // The same through an update, sent by the form
  await page.route(/expenses\.update/, async (route) => {
    const body = route.request().postDataJSON()
    body['0'].json.expenseFormValues.category = id
    await route.continue({ postData: JSON.stringify(body) })
  })
  await page.goto(`/groups/${groupId}/expenses`)
  await expect(page.getByText('Stolen')).toHaveCount(0)
  await openExpense(page, 'Visit')
  const response = page.waitForResponse(/expenses\.update/)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  expect(await (await response).text()).toContain(`Invalid category ID: ${id}`)

  // Nor does its id in a link tell its name.
  await page.goto(`/groups/${groupId}/expenses/create?categoryId=${id}`)
  await expect(category(page)).toHaveText('General')
  await expect(page.getByText('Secret')).toHaveCount(0)
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 740 } })

  test('adds a category from the drawer', async ({ page }) => {
    const name = 'Ünbreakable'.repeat(4) + ' temple'
    expect(name.length).toBeGreaterThan(50)
    const longest = name.slice(0, 50)
    await openForm(page, await newGroup(page))
    await searchCategory(page, longest)
    await addOption(page, longest).click()
    await expect(search(page)).toBeHidden()
    await expect(category(page)).toHaveText(longest)
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      ),
    ).toBeLessThanOrEqual(0)
  })
})
