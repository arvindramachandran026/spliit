import { getGroupExpenseMonths } from '@/lib/api'
import { baseProcedure } from '@/trpc/init'
import { z } from 'zod'

/**
 * The months a group has expenses in, with the total of each. It creates the
 * recurring expenses that are due, so clients load it before the expenses of a
 * month rather than along with them.
 */
export const listGroupExpenseMonthsProcedure = baseProcedure
  .input(z.object({ groupId: z.string().min(1).max(64) }))
  .query(async ({ input: { groupId } }) => ({
    months: await getGroupExpenseMonths(groupId),
  }))
