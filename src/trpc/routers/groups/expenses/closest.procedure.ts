import { MAX_AMOUNT } from '@/lib/amount-search'
import { getClosestExpenses } from '@/lib/api'
import { baseProcedure } from '@/trpc/init'
import { z } from 'zod'

/** The expenses of a group whose amounts are the closest to one, nearest first. */
export const listClosestGroupExpensesProcedure = baseProcedure
  .input(
    z.object({
      groupId: z.string().min(1).max(64),
      /** In minor units of the group currency. */
      amount: z.number().int().min(1).max(MAX_AMOUNT),
    }),
  )
  .query(async ({ input: { groupId, amount } }) => ({
    expenses: await getClosestExpenses(groupId, amount),
  }))
