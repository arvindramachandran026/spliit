/**
 * `/groups/[groupId]/expenses` and the Balances tab, against the large group.
 *
 * `months` and `first-page` mirror what the page actually issues on mount, one
 * after the other: the layout's `groups.get` batched with the list's
 * `groups.expenses.months`, then `groups.expenses.list` at PAGE_SIZE for the
 * month that is open (src/app/groups/[groupId]/expenses/expense-list.tsx).
 *
 * The other three steps each target a query shape that is cheap on a small
 * group and progressively less so on a large one:
 *
 * - `deep-page`  offset pagination (`nextCursor = cursor + limit`) against an
 *   `orderBy` that has no matching index, over the whole group. Only a search
 *   still pages through more than a month.
 * - `search`     `title: { contains, mode: 'insensitive' }`, i.e. an unindexed
 *   scan of the group's expenses.
 * - `balances`   `getGroupExpenses(groupId)` with no `take` at all -- the whole
 *   group is loaded to compute balances in JS.
 */
import { batched, single } from '../client'
import {
  config,
  deepPageOffset,
  groupId,
  LARGE_GROUP,
  OPEN_MONTH,
  SEARCH_TOKEN,
} from '../config'
import type { Step } from '../harness'

const id = groupId(LARGE_GROUP)

export const viewGroup: Step[] = [
  {
    name: 'view-group:months',
    /** Rows: the group's participants plus the months of its expenses. */
    run: async () => {
      const [group, expenses] = await Promise.all([
        batched.groups.get.query({ groupId: id }),
        batched.groups.expenses.months.query({ groupId: id }),
      ])
      return (group.group?.participants.length ?? 0) + expenses.months.length
    },
  },
  {
    name: 'view-group:first-page',
    /** Rows: the first page of expenses of a month. */
    run: async () => {
      const expenses = await batched.groups.expenses.list.query({
        groupId: id,
        cursor: 0,
        limit: config.pageSize,
        month: OPEN_MONTH,
      })
      return expenses.expenses.length
    },
  },
  {
    name: 'view-group:deep-page',
    /** Rows: one page of expenses, fetched from halfway down the list. */
    run: async () => {
      const expenses = await single.groups.expenses.list.query({
        groupId: id,
        cursor: deepPageOffset,
        limit: config.pageSize,
      })
      return expenses.expenses.length
    },
  },
  {
    name: 'view-group:search',
    /** Rows: one page of matches for a token seeded into every 10th expense. */
    run: async () => {
      const expenses = await single.groups.expenses.list.query({
        groupId: id,
        cursor: 0,
        limit: config.pageSize,
        filter: SEARCH_TOKEN,
      })
      return expenses.expenses.length
    },
  },
  {
    name: 'view-group:balances',
    /** Rows: balances plus suggested reimbursements. */
    run: async () => {
      const result = await single.groups.balances.list.query({ groupId: id })
      return Object.keys(result.balances).length + result.reimbursements.length
    },
  },
]
