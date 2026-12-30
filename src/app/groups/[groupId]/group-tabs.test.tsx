import { GroupTabs } from '@/app/groups/[groupId]/group-tabs'
import '@testing-library/jest-dom'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { createContext, startTransition, use, useEffect, useState } from 'react'

const push = jest.fn<void, [string]>()
const prefetch = jest.fn<void, [string]>()
const mockRouter = { push, prefetch }
const MockPathname = createContext('')

jest.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}))
jest.mock('next/navigation', () => ({
  usePathname: () => use(MockPathname),
  useRouter: () => mockRouter,
}))

type Navigate = (next: string | Promise<string>) => void

/**
 * Stands in for the app router, which keeps its state as a promise that
 * suspends the navigation's transition until the server has replied.
 */
function FakeRouter({ onReady }: { onReady: (navigate: Navigate) => void }) {
  const [state, setState] = useState<string | Promise<string>>('expenses')
  useEffect(() => {
    onReady((next) => startTransition(() => setState(next)))
  }, [onReady])
  const pathname = `/groups/abc/${typeof state === 'string' ? state : use(state)}`

  return (
    <MockPathname value={pathname}>
      <span data-testid="pathname">{pathname}</span>
      <GroupTabs groupId="abc" />
    </MockPathname>
  )
}

const tab = (name: string) => screen.getByRole('tab', { name })

/** What a real tap dispatches: Radix listens to both mousedown and focus. */
async function tap(name: string) {
  await act(async () => {
    fireEvent.mouseDown(tab(name), { button: 0 })
  })
  await act(async () => {
    tab(name).focus()
  })
  await act(async () => {
    fireEvent.click(tab(name))
  })
}

/** Enter on a focused tab: the browser follows the keydown with a click. */
async function pressEnter(name: string) {
  await act(async () => {
    fireEvent.keyDown(tab(name), { key: 'Enter' })
  })
  await act(async () => {
    fireEvent.click(tab(name))
  })
}

function expectSelected(name: string) {
  expect(tab(name)).toHaveAttribute('aria-selected', 'true')
  expect(screen.getAllByRole('tab', { selected: true })).toHaveLength(1)
}

describe('GroupTabs', () => {
  let navigate: Navigate
  let settle: Record<string, () => Promise<void>>

  beforeEach(() => {
    jest.clearAllMocks()
    settle = {}
    push.mockImplementation((href) => {
      const target = href.split('/').pop()!
      let resolve: (tab: string) => void
      navigate(new Promise<string>((r) => (resolve = r)))
      settle[target] = () => act(async () => resolve(target))
    })
    render(<FakeRouter onReady={(n) => (navigate = n)} />)
  })

  it('highlights the tapped tab before the navigation completes', async () => {
    expectSelected('Expenses.title')
    await tap('Balances.title')

    expectSelected('Balances.title')
    expect(screen.getByTestId('pathname')).toHaveTextContent(
      '/groups/abc/expenses',
    )
    expect(push).toHaveBeenCalledWith('/groups/abc/balances')

    await settle.balances()
    expect(screen.getByTestId('pathname')).toHaveTextContent(
      '/groups/abc/balances',
    )
    expectSelected('Balances.title')
  })

  it('navigates once however often the pending tab is tapped', async () => {
    await tap('Balances.title')
    await tap('Balances.title')
    await tap('Balances.title')

    expect(push).toHaveBeenCalledTimes(1)
  })

  it('goes to the latest tab when another is tapped while pending', async () => {
    await tap('Balances.title')
    await tap('Stats.title')

    expectSelected('Stats.title')
    expect(push.mock.calls).toEqual([
      ['/groups/abc/balances'],
      ['/groups/abc/stats'],
    ])

    await settle.stats()
    expectSelected('Stats.title')
  })

  it('returns to the current tab when the navigation goes nowhere', async () => {
    await tap('Balances.title')
    expectSelected('Balances.title')

    await act(async () => navigate('expenses'))
    expectSelected('Expenses.title')
  })

  it('follows navigations that did not start from a tab', async () => {
    await tap('Balances.title')
    await settle.balances()

    await act(async () => navigate('expenses'))
    expectSelected('Expenses.title')
  })

  it('stays put when the tab of the current page is activated', async () => {
    await tap('Expenses.title')
    await pressEnter('Expenses.title')

    expect(push).not.toHaveBeenCalled()
  })

  it.each(['expenses/create', 'expenses/xyz/edit'])(
    'goes back to the expenses from %s, once',
    async (page) => {
      await act(async () => navigate(page))
      expectSelected('Expenses.title')

      await tap('Expenses.title')
      await tap('Expenses.title')
      await pressEnter('Expenses.title')
      expect(push.mock.calls).toEqual([['/groups/abc/expenses']])
      expectSelected('Expenses.title')

      await settle.expenses()
      expect(screen.getByTestId('pathname')).toHaveTextContent(
        /^\/groups\/abc\/expenses$/,
      )
      await tap('Expenses.title')
      expect(push).toHaveBeenCalledTimes(1)
    },
  )

  it('goes back to the expenses from the form with the keyboard', async () => {
    await act(async () => navigate('expenses/create'))

    // Reaching the selected tab with the Tab key must not leave the form.
    await act(async () => tab('Expenses.title').focus())
    expect(push).not.toHaveBeenCalled()

    await pressEnter('Expenses.title')
    await pressEnter('Expenses.title')
    expect(push.mock.calls).toEqual([['/groups/abc/expenses']])
  })

  it('navigates once per tap when changing one’s mind on the form', async () => {
    await act(async () => navigate('expenses/create'))
    await tap('Balances.title')
    await tap('Expenses.title')

    expect(push.mock.calls).toEqual([
      ['/groups/abc/balances'],
      ['/groups/abc/expenses'],
    ])
    await settle.expenses()
    expectSelected('Expenses.title')
  })

  it('opens a tab once with the arrow keys and Enter', async () => {
    await act(async () => tab('Expenses.title').focus())
    await act(async () => {
      fireEvent.keyDown(tab('Expenses.title'), { key: 'ArrowRight' })
      // Radix moves the focus in a timeout.
      await new Promise((resolve) => setTimeout(resolve))
    })
    expectSelected('Balances.title')
    await pressEnter('Balances.title')

    expect(push.mock.calls).toEqual([['/groups/abc/balances']])
  })

  it('prefetches the other tabs', () => {
    expect(prefetch.mock.calls.map(([href]) => href)).toEqual([
      '/groups/abc/balances',
      '/groups/abc/stats',
      '/groups/abc/activity',
      '/groups/abc/edit',
    ])
  })
})
