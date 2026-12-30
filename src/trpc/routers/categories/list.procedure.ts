import { getCategories } from '@/lib/api'
import { baseProcedure } from '@/trpc/init'
import { z } from 'zod'

/** The built-in categories, along with those of the given group if any. */
export const listCategoriesProcedure = baseProcedure
  .input(z.object({ groupId: z.string().min(1).max(64) }).optional())
  .query(async ({ input }) => {
    return { categories: await getCategories(input?.groupId) }
  })
