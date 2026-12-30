import { createTRPCRouter } from '@/trpc/init'
import { listClosestGroupExpensesProcedure } from '@/trpc/routers/groups/expenses/closest.procedure'
import { createGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/create.procedure'
import { deleteGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/delete.procedure'
import { getGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/get.procedure'
import { listGroupExpensesProcedure } from '@/trpc/routers/groups/expenses/list.procedure'
import { listGroupExpenseMonthsProcedure } from '@/trpc/routers/groups/expenses/months.procedure'
import { suggestExpenseCategoryProcedure } from '@/trpc/routers/groups/expenses/suggest-category.procedure'
import { updateGroupExpenseProcedure } from '@/trpc/routers/groups/expenses/update.procedure'

export const groupExpensesRouter = createTRPCRouter({
  list: listGroupExpensesProcedure,
  months: listGroupExpenseMonthsProcedure,
  closest: listClosestGroupExpensesProcedure,
  suggestCategory: suggestExpenseCategoryProcedure,
  get: getGroupExpenseProcedure,
  create: createGroupExpenseProcedure,
  update: updateGroupExpenseProcedure,
  delete: deleteGroupExpenseProcedure,
})
