import { getSuggestedCategoryId } from '@/lib/api'
import { baseProcedure } from '@/trpc/init'
import { z } from 'zod'

/** The id of the category that suits the title of a new expense, or null. */
export const suggestExpenseCategoryProcedure = baseProcedure
  .input(
    z.object({
      groupId: z.string().min(1).max(64),
      title: z.string().max(200),
    }),
  )
  .query(async ({ input: { groupId, title } }) => ({
    categoryId: await getSuggestedCategoryId(groupId, title),
  }))
