'use client'

import { RuntimeFeatureFlags } from '@/lib/featureFlags'
import { trpc } from '@/trpc/client'
import { useQueryClient } from '@tanstack/react-query'
import { getQueryKey } from '@trpc/react-query'
import { useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { ExpenseForm } from './expense-form'

/** How long a saved form waits for the refreshed expense before it closes. */
const REFRESH_TIMEOUT_MS = 5_000

export function EditExpenseForm({
  groupId,
  expenseId,
  runtimeFeatureFlags,
}: {
  groupId: string
  expenseId: string
  runtimeFeatureFlags: RuntimeFeatureFlags
}) {
  const { data: groupData } = trpc.groups.get.useQuery({ groupId })
  const group = groupData?.group

  const { data: categoriesData } = trpc.categories.list.useQuery({
    groupId,
  })
  const categories = categoriesData?.categories

  const { data: expenseData } = trpc.groups.expenses.get.useQuery({
    groupId,
    expenseId,
  })
  const expense = expenseData?.expense

  const { mutateAsync: updateExpenseMutateAsync } =
    trpc.groups.expenses.update.useMutation()
  const { mutateAsync: deleteExpenseMutateAsync } =
    trpc.groups.expenses.delete.useMutation()

  const utils = trpc.useUtils()
  const router = useRouter()

  // The form only reads the expense when it mounts, so it must never open with
  // a cached one that a save has outdated. If the refresh has not succeeded by
  // the time this form closes, forget the expense: the next visit loads it. Not
  // before, as this form would go blank without it.
  const queryClient = useQueryClient()
  useEffect(
    () => () =>
      queryClient.removeQueries({
        queryKey: getQueryKey(
          trpc.groups.expenses.get,
          { groupId, expenseId },
          'query',
        ),
        exact: true,
        predicate: (query) => query.state.isInvalidated,
      }),
    [queryClient, groupId, expenseId],
  )

  if (!group || !categories || !expense) return null

  return (
    <ExpenseForm
      group={group}
      expense={expense}
      categories={categories}
      onSubmit={async (expenseFormValues, participantId) => {
        await updateExpenseMutateAsync({
          expenseId,
          groupId,
          expenseFormValues,
          participantId,
        })
        utils.groups.expenses.invalidate()
        utils.groups.stats.invalidate()
        // Joins the request the invalidation has just started. It never rejects,
        // and the save is done, so a slow or failing one only delays leaving.
        await Promise.race([
          utils.groups.expenses.get.refetch({ groupId, expenseId }, undefined, {
            cancelRefetch: false,
          }),
          new Promise((resolve) => setTimeout(resolve, REFRESH_TIMEOUT_MS)),
        ])
        router.push(`/groups/${group.id}`)
      }}
      onDelete={async (participantId) => {
        await deleteExpenseMutateAsync({
          expenseId,
          groupId,
          participantId,
        })
        utils.groups.expenses.invalidate()
        utils.groups.stats.invalidate()
        router.push(`/groups/${group.id}`)
      }}
      runtimeFeatureFlags={runtimeFeatureFlags}
    />
  )
}
