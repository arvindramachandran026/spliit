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

  it('prefetches the other tabs', () => {
    expect(prefetch.mock.calls.map(([href]) => href)).toEqual([
      '/groups/abc/balances',
      '/groups/abc/information',
      '/groups/abc/stats',
      '/groups/abc/activity',
      '/groups/abc/edit',
    ])
  })
})
