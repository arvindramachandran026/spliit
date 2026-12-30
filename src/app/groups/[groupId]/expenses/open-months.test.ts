import { act, renderHook } from '@testing-library/react'
import {
  readToggledMonths,
  useToggledMonths,
  writeToggledMonths,
} from './open-months'

const KEY = 'group-1-toggledMonths'

beforeEach(() => sessionStorage.clear())
afterEach(() => jest.restoreAllMocks())

it('remembers months per group', () => {
  writeToggledMonths('group-1', { '2026-12': false, '2026-11': true })
  expect(readToggledMonths('group-1')).toEqual({
    '2026-12': false,
    '2026-11': true,
  })
  expect(readToggledMonths('group-2')).toEqual({})
})

it.each(['', 'junk', 'null', '12', '"2026-12"', '[true]', '{"a":'])(
  'ignores a stored %p',
  (stored) => {
    sessionStorage.setItem(KEY, stored)
    expect(readToggledMonths('group-1')).toEqual({})
  },
)

it('keeps only the usable entries', () => {
  sessionStorage.setItem(
    KEY,
    '{"2026-12":true,"2026-11":"no","2026-13":true,"x":false,"2026-10":null}',
  )
  expect(readToggledMonths('group-1')).toEqual({ '2026-12': true })
})

it('works without storage', () => {
  const denied = () => {
    throw new Error('denied')
  }
  jest.spyOn(Storage.prototype, 'getItem').mockImplementation(denied)
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(denied)

  const { result } = renderHook(() => useToggledMonths('group-1'))
  expect(result.current.toggledMonths).toEqual({})
  act(() => result.current.setMonthOpen('2026-12', false))
  expect(result.current.toggledMonths).toEqual({ '2026-12': false })
})

it('restores what was toggled on the next visit', () => {
  const visit = () => renderHook(() => useToggledMonths('group-1'))
  const first = visit()
  act(() => first.result.current.setMonthOpen('2026-12', false))
  act(() => first.result.current.setMonthOpen('2026-11', true))
  first.unmount()

  expect(visit().result.current.toggledMonths).toEqual({
    '2026-12': false,
    '2026-11': true,
  })
})
