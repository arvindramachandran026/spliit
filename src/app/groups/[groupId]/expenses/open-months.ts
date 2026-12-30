import { MONTH_KEY_PATTERN } from '@/lib/date-groups'
import { useState } from 'react'

/** Whether a month was left open (`true`) or closed (`false`), by month key. */
export type ToggledMonths = Record<string, boolean>

const storageKey = (groupId: string) => `${groupId}-toggledMonths`

/** Reads what this tab remembers of a group; anything unusable is ignored. */
export function readToggledMonths(groupId: string): ToggledMonths {
  try {
    const stored: unknown = JSON.parse(
      sessionStorage.getItem(storageKey(groupId)) ?? '{}',
    )
    return Object.fromEntries(
      Object.entries(stored ?? {}).filter(
        ([month, open]) =>
          MONTH_KEY_PATTERN.test(month) && typeof open === 'boolean',
      ),
    )
  } catch {
    // Storage is unavailable (as on the server) or holds something else.
    return {}
  }
}

export function writeToggledMonths(groupId: string, months: ToggledMonths) {
  try {
    sessionStorage.setItem(storageKey(groupId), JSON.stringify(months))
  } catch {
    // Storage is unavailable or full: the months are just not remembered.
  }
}

/**
 * The months the user opened or closed in this tab. The months themselves are
 * never known while hydrating, so reading storage right away cannot mismatch.
 */
export function useToggledMonths(groupId: string) {
  const [toggledMonths, setToggledMonths] = useState(() =>
    readToggledMonths(groupId),
  )

  const setMonthOpen = (month: string, open: boolean) => {
    const months = { ...toggledMonths, [month]: open }
    setToggledMonths(months)
    writeToggledMonths(groupId, months)
  }

  return { toggledMonths, setMonthOpen }
}
