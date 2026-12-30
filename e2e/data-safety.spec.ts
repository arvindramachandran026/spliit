import { addExpense, createGroup, expenseCard, uniqueSuffix } from './app'
import { expect, test } from './fixtures'
import { fillStable } from './ui'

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
