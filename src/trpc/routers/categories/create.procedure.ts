import { createCategory } from '@/lib/api'
import { categoryNameSchema } from '@/lib/categories'
import { baseProcedure } from '@/trpc/init'
import { z } from 'zod'

/** Adds a category for a group only, or returns the one it already has. */
export const createCategoryProcedure = baseProcedure
  .input(
    z.object({
      groupId: z.string().min(1).max(64),
      name: categoryNameSchema,
    }),
  )
  .mutation(async ({ input: { groupId, name } }) => ({
    category: await createCategory(groupId, name),
  }))
