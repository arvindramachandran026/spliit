import { ExpenseFormInput, ExpenseFormValues } from '@/lib/schemas'
import { trpc } from '@/trpc/client'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { UseFormReturn } from 'react-hook-form'
import { useDebouncedCallback } from 'use-debounce'

const GENERAL_CATEGORY_ID = 0
const TITLE_MAX = 200

/**
 * Picks the category of a new expense from its title, until the user picks one.
 *
 * `enabled` must only be true for a form whose category starts as General: this
 * is what the category goes back to when nothing suits the title.
 */
export function useCategorySuggestion({
  form,
  groupId,
  enabled,
  isReimbursement,
}: {
  form: UseFormReturn<ExpenseFormInput, any, ExpenseFormValues>
  groupId: string
  enabled: boolean
  isReimbursement: boolean
}) {
  const utils = trpc.useUtils()
  const pickedByUser = useRef(false)
  /** Identifies the last lookup: the response of any other is out of date. */
  const lastLookup = useRef(0)
  /** The title the category was last picked from. */
  const suggestedFor = useRef('')
  /**
   * The category picked from the title, null once it went back to General, or
   * undefined as long as the category shown has nothing to do with the title.
   */
  const [suggestedId, setSuggestedId] = useState<number | null>()

  const apply = (categoryId: number | null) => {
    const value = categoryId ?? GENERAL_CATEGORY_ID
    if (form.getValues('category') !== value) form.setValue('category', value)
    setSuggestedId((previous) =>
      categoryId === null && previous === undefined ? undefined : categoryId,
    )
  }

  const lookUp = async () => {
    if (!enabled || pickedByUser.current) return
    const lookup = ++lastLookup.current
    const title = form.getValues('title').trim()
    if (isReimbursement || !title) return apply(null)
    try {
      const { categoryId } = await utils.groups.expenses.suggestCategory.fetch({
        groupId,
        title: title.slice(0, TITLE_MAX),
      })
      if (lookup !== lastLookup.current) return
      suggestedFor.current = title
      apply(categoryId)
    } catch {
      // This is only a convenience: leave the category as it is.
    }
  }
  const lookUpLater = useDebouncedCallback(lookUp, 400)

  const cancel = () => {
    lookUpLater.cancel()
    lastLookup.current++
  }

  const lookUpNow = useEffectEvent(() => {
    lookUpLater.cancel()
    void lookUp()
  })
  // On mount, for a title that comes from the URL, then whenever the expense
  // becomes a reimbursement or stops being one.
  useEffect(() => lookUpNow(), [isReimbursement])

  return {
    suggestedId,
    onTitleChange: () => {
      if (!enabled || pickedByUser.current) return
      cancel()
      void lookUpLater()
    },
    onTitleBlur: () => void lookUpLater.flush(),
    onUserPick: () => {
      pickedByUser.current = true
      cancel()
      setSuggestedId(undefined)
    },
    /**
     * Keeps the category from changing while the expense is being saved. One
     * picked from a previous title is not saved with the current one.
     */
    pause: () => {
      cancel()
      const isOutdated =
        suggestedId != null &&
        form.getValues('title').trim() !== suggestedFor.current
      if (isOutdated) apply(null)
    },
    resume: () => void lookUp(),
  }
}
