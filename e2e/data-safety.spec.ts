import { addExpense, createGroup, expenseCard, uniqueSuffix } from './app'
import { expect, test } from './fixtures'
import { fillStable, selectRadixOption } from './ui'

type Page = import('@playwright/test').Page

const newParticipant = (page: Page) =>
  page.locator('input[name^="participants."]').last()

async function addParticipant(page: Page, name: string) {
  const inputs = page.locator('input[name^="participants."]')
  const count = await inputs.count()
  await page.getByRole('button', { name: 'Add participant' }).click()
  await expect(inputs).toHaveCount(count + 1)
  await fillStable(newParticipant(page), name)
}

async function save(page: Page) {
  const saved = page.waitForResponse(
    (response) => response.url().includes('groups.update') && response.ok(),
  )
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await saved
}

const participantNames = (page: Page) =>
  page
    .locator('input[name^="participants."]')
    .evaluateAll((inputs) =>
      inputs.map((input) => (input as HTMLInputElement).value).sort(),
    )

test('saving outdated settings keeps what others added meanwhile', async ({
  page,
}) => {
  const groupId = await createGroup(page, {
    name: `E2E Stale ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob', 'Carol'],
  })
  await page.goto(`/groups/${groupId}/edit`)
  await expect(newParticipant(page)).toBeVisible()

  // Someone else adds two participants, one of whom pays for something.
  const other = await page.context().newPage()
  await other.goto(`/groups/${groupId}/edit`)
  await expect(newParticipant(other)).toBeVisible()
  await addParticipant(other, 'Dan')
  await addParticipant(other, 'Erin')
  await save(other)
  await addExpense(other, groupId, {
    title: 'Paid by Dan',
    amount: '80',
    paidBy: 'Dan',
  })

  // The first page knows of neither. Carol has no expense of her own, but has
  // a share of that one by now.
  const renamed = `E2E Stale renamed ${uniqueSuffix()}`
  await fillStable(page.locator('input[name="name"]'), renamed)
  await save(page)

  await page.reload()
  await expect(page.locator('input[name="name"]')).toHaveValue(renamed)
  await expect
    .poll(() => participantNames(page))
    .toEqual(['Alice', 'Bob', 'Carol', 'Dan', 'Erin'])
  await page.goto(`/groups/${groupId}/expenses`)
  await expect(expenseCard(page, 'Paid by Dan')).toBeVisible()
})

test('participants can be added, saved twice and removed', async ({ page }) => {
  const groupId = await createGroup(page, {
    name: `E2E Participants ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob'],
  })
  await page.goto(`/groups/${groupId}/edit`)
  await expect(newParticipant(page)).toBeVisible()
  await addParticipant(page, 'Dan')
  await save(page)
  // Saving again from the same page must not add Dan once more.
  await expect(page.getByRole('button', { name: 'Save' })).toBeEnabled()
  await save(page)
  await page.reload()
  await expect
    .poll(() => participantNames(page))
    .toEqual(['Alice', 'Bob', 'Dan'])

  const dan = page.getByRole('listitem').filter({
    has: page.locator('input[name^="participants."][value="Dan"]'),
  })
  await dan.getByRole('button').click()
  await save(page)
  await page.reload()
  await expect.poll(() => participantNames(page)).toEqual(['Alice', 'Bob'])
})

test('a mistyped year is refused with an explanation', async ({ page }) => {
  const groupId = await createGroup(page, {
    name: `E2E Year ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob'],
  })
  await page.goto(`/groups/${groupId}/expenses/create`)
  await fillStable(page.locator('input[name="title"]'), 'Typo')
  await page.locator('input[type="date"]').fill('20260-12-30')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(
    page.getByText('The year must be between 2000 and 2099.'),
  ).toBeVisible()
  await expect(page).toHaveURL(/\/expenses\/create/)
})

test('an expense cannot be reached through another group', async ({ page }) => {
  const groupId = await createGroup(page, {
    name: `E2E Owner ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob'],
  })
  await addExpense(page, groupId, {
    title: 'Private',
    amount: '80',
    paidBy: 'Alice',
  })
  const otherGroupId = await createGroup(page, {
    name: `E2E Stranger ${uniqueSuffix()}`,
    participants: ['Mallory', 'Trudy'],
  })

  const exported = async () => {
    const response = await page.request.get(
      `/groups/${groupId}/expenses/export/json`,
    )
    return (await response.json()).expenses
  }
  const listed = await page.request.get('/api/trpc/groups.expenses.list', {
    params: { input: JSON.stringify({ json: { groupId } }) },
  })
  const [{ id: expenseId }] = (await listed.json()).result.data.json.expenses

  const read = (id: string) =>
    page.request.get('/api/trpc/groups.expenses.get', {
      params: { input: JSON.stringify({ json: { groupId: id, expenseId } }) },
    })
  expect((await read(groupId)).status()).toBe(200)
  expect((await read(otherGroupId)).status()).toBe(404)

  const remove = (id: string) =>
    page.request.post('/api/trpc/groups.expenses.delete', {
      data: { json: { groupId: id, expenseId } },
    })
  await remove(otherGroupId)
  expect(await exported()).toHaveLength(1)
  await remove(groupId)
  expect(await exported()).toHaveLength(0)
})

/** Calls the API as the form does, for what the form itself does not allow. */
async function createExpense(page: Page, groupId: string, overrides: object) {
  const group = await page.request.get('/api/trpc/groups.get', {
    params: { input: JSON.stringify({ json: { groupId } }) },
  })
  const { participants } = (await group.json()).result.data.json.group
  return page.request.post('/api/trpc/groups.expenses.create', {
    data: {
      json: {
        groupId,
        expenseFormValues: {
          expenseDate: '2026-12-01T00:00:00.000Z',
          title: 'Expense',
          category: 0,
          amount: 1000,
          paidBy: participants[0].id,
          paidFor: participants.map(({ id }: { id: string }) => ({
            participant: id,
            shares: 100,
          })),
          splitMode: 'EVENLY',
          saveDefaultSplittingOptions: false,
          isReimbursement: false,
          documents: [],
          recurrenceRule: 'NONE',
          ...overrides,
        },
      },
    },
  })
}

test('too large an amount is explained by the form', async ({ page }) => {
  const groupId = await createGroup(page, {
    name: `E2E Large ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob'],
  })
  await page.goto(`/groups/${groupId}/expenses/create`)
  await fillStable(page.locator('input[name="title"]'), 'House')
  await selectRadixOption(page, page.getByTestId('paid-by'), 'Alice')
  const amount = page.locator('input[name="amount"]')
  const error = page.getByText('The amount must be lower than 10,000,000.')
  for (const value of ['25000000', '-25000000']) {
    await fillStable(amount, value)
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(error).toBeVisible()
    await fillStable(amount, '100')
    await expect(error).toBeHidden()
  }
})

test('an expense that is not saved leaves no trace', async ({ page }) => {
  const groupId = await createGroup(page, {
    name: `E2E Refused ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob'],
  })
  const refused = [
    { amount: -3_000_000_000 },
    { amount: 10.5 },
    { title: 'a\0b' },
    { paidFor: [{ participant: 'nobody', shares: 100 }] },
  ]
  for (const overrides of refused)
    expect((await createExpense(page, groupId, overrides)).ok()).toBe(false)
  expect((await createExpense(page, groupId, {})).ok()).toBe(true)

  const response = await page.request.get(
    `/groups/${groupId}/expenses/export/json`,
  )
  const { expenses, activities } = await response.json()
  expect(expenses).toHaveLength(1)
  expect(activities).toHaveLength(1)
})

test('everyone sees all occurrences of a recurring expense at once', async ({
  page,
}) => {
  const groupId = await createGroup(page, {
    name: `E2E Together ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob'],
  })
  const days = 60
  await createExpense(page, groupId, {
    title: 'Daily',
    recurrenceRule: 'DAILY',
    expenseDate: new Date(Date.now() - days * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10),
  })

  const counts = await Promise.all(
    Array.from({ length: 15 }, async () => {
      const response = await page.request.get(
        '/api/trpc/groups.expenses.months',
        { params: { input: JSON.stringify({ json: { groupId } }) } },
      )
      const { months } = (await response.json()).result.data.json
      return months.reduce(
        (sum: number, { count }: { count: number }) => sum + count,
        0,
      )
    }),
  )
  // One more in the unlikely case that midnight has just passed.
  expect([days + 1, days + 2]).toContain(counts[0])
  expect(new Set(counts).size).toBe(1)
})
