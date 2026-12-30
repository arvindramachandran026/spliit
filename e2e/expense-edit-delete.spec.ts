import {
  addExpense,
  createGroup,
  expectBalance,
  EXPENSES_URL,
  openExpense,
  openTab,
  paidForRow,
  uniqueSuffix,
} from './app'
import { expect, test } from './fixtures'
import { fillStable, money, setChecked } from './ui'

test('edits an expense and recomputes balances', async ({ page }) => {
  const groupId = await createGroup(page, {
    name: `E2E Edit ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob', 'Carol'],
  })

  await addExpense(page, groupId, {
    title: 'Groceries',
    amount: '60',
    paidBy: 'Alice',
  })

  await openExpense(page, 'Groceries')

  // The form must arrive pre-filled with what we created.
  await expect(page.locator('input[name="title"]')).toHaveValue('Groceries')
  await expect(page.locator('input[name="amount"]')).toHaveValue(/^60/)
  await expect(page.getByTestId('paid-by')).toContainText('Alice')
  for (const name of ['Alice', 'Bob', 'Carol']) {
    await expect(paidForRow(page, name).getByRole('checkbox')).toHaveAttribute(
      'aria-checked',
      'true',
    )
  }

  await fillStable(page.locator('input[name="title"]'), 'Groceries and wine')
  await fillStable(page.locator('input[name="amount"]'), '90')
  await setChecked(paidForRow(page, 'Carol').getByRole('checkbox'), false)

  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.waitForURL(EXPENSES_URL, { timeout: 30_000 })

  const card = page
    .getByTestId('expense-card')
    .filter({ hasText: 'Groceries and wine' })
  await expect(card).toContainText(money(90))
  await expect(card).toContainText('Paid by Alice for Alice, Bob')

  // 90 split between Alice and Bob only.
  await openTab(page, 'Balances')
  await expectBalance(page, 'Alice', 45)
  await expectBalance(page, 'Bob', -45)
  await expectBalance(page, 'Carol', 0)
})

test('deletes an expense and clears the balances', async ({ page }) => {
  const groupId = await createGroup(page, {
    name: `E2E Delete ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob', 'Carol'],
  })

  await addExpense(page, groupId, {
    title: 'Museum',
    amount: '60',
    paidBy: 'Alice',
  })

  await openTab(page, 'Balances')
  await expectBalance(page, 'Alice', 40)

  await openTab(page, 'Expenses')
  await openExpense(page, 'Museum')

  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Delete this expense?')
  await dialog.getByRole('button', { name: 'Yes', exact: true }).click()

  await page.waitForURL(EXPENSES_URL, { timeout: 30_000 })
  await expect(page.getByTestId('expense-card')).toHaveCount(0)
  await expect(page.getByText(/doesn.t contain any expense yet/)).toBeVisible()

  await openTab(page, 'Balances')
  await expectBalance(page, 'Alice', 0)
  await expectBalance(page, 'Bob', 0)
  await expectBalance(page, 'Carol', 0)
  await expect(page.getByText(/doesn.t need any reimbursement/)).toBeVisible()
})

/** Requests are batched, so the procedure is one of several in the path. */
const isExpenseRequest = (url: URL) =>
  /\/api\/trpc\/(.*,)?groups\.expenses\.get(,|$)/.test(
    decodeURIComponent(url.pathname),
  )

test('reopens an expense with the saved values when the refresh is slow', async ({
  page,
}) => {
  const groupId = await createGroup(page, {
    name: `E2E Slow Refresh ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob'],
  })
  await addExpense(page, groupId, {
    title: 'Museum',
    amount: '20',
    paidBy: 'Alice',
    notes: 'Old notes',
  })
  await openExpense(page, 'Museum')
  const notes = page.locator('textarea[name="notes"]')
  await expect(notes).toHaveValue('Old notes')
  await fillStable(notes, 'New notes')

  let requests = 0
  await page.route(isExpenseRequest, async (route) => {
    requests++
    await new Promise((resolve) => setTimeout(resolve, 4_000))
    await route.continue()
  })
  await page.getByRole('button', { name: 'Save', exact: true }).click()

  // The form waits for the refresh, with what was typed still in place.
  await expect.poll(() => requests).toBe(1)
  await expect(page.getByRole('button', { name: /^Saving/ })).toBeDisabled()
  await expect(notes).toHaveValue('New notes')

  await page.waitForURL(EXPENSES_URL, { timeout: 30_000 })
  expect(requests).toBe(1)
  await openExpense(page, 'Museum')
  await expect(notes).toHaveValue('New notes')
})

test('never reopens an expense with outdated values when the refresh fails', async ({
  page,
}) => {
  const groupId = await createGroup(page, {
    name: `E2E Failed Refresh ${uniqueSuffix()}`,
    participants: ['Alice', 'Bob'],
  })
  await addExpense(page, groupId, {
    title: 'Museum',
    amount: '20',
    paidBy: 'Alice',
    notes: 'Old notes',
  })
  await openExpense(page, 'Museum')
  const notes = page.locator('textarea[name="notes"]')
  await expect(notes).toHaveValue('Old notes')
  await fillStable(notes, 'New notes')

  let failing = true
  await page.route(isExpenseRequest, async (route) => {
    if (failing) return route.abort()
    // Slow enough that a form opened with outdated values would show them.
    await new Promise((resolve) => setTimeout(resolve, 2_000))
    await route.continue()
  })
  await page.getByRole('button', { name: 'Save', exact: true }).click()

  // The expense is saved, so the form closes all the same.
  await page.waitForURL(EXPENSES_URL, { timeout: 30_000 })
  failing = false
  await openExpense(page, 'Museum')
  await expect(notes).toHaveValue('New notes')
})
