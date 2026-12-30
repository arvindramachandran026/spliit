import { TabLoading } from '@/app/groups/[groupId]/tab-loading'

// The `(list)` route group keeps this off `/expenses/create` and
// `/expenses/[expenseId]/edit`, which would otherwise inherit it.
export default function ExpensesLoading() {
  return (
    <TabLoading className="mb-4 rounded-none -mx-4 border-x-0 sm:border-x sm:rounded-lg sm:mx-0" />
  )
}
