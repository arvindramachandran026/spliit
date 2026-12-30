import {
  ActivityType,
  Expense,
  Prisma,
  RecurrenceRule,
  RecurringExpenseLink,
} from '@/generated/prisma/client'
import {
  CUSTOM_GROUPING,
  getCategoryNameKey,
  MAX_CUSTOM_CATEGORIES,
} from '@/lib/categories'
import { builtInCategories } from '@/lib/category-keywords'
import { suggestCategory } from '@/lib/category-suggestion'
import {
  ExpenseMonth,
  getExpenseMonths,
  getMonthRange,
} from '@/lib/date-groups'
import { prisma } from '@/lib/prisma'
import { randomId } from '@/lib/random'
import { nextRecurringDate, usesAnchorDay } from '@/lib/recurrence'
import { ExpenseFormValues, GroupFormValues } from '@/lib/schemas'
import { TRPCError } from '@trpc/server'

// Re-exported for backwards compatibility with existing server-side importers.
export { randomId }

export async function createGroup(groupFormValues: GroupFormValues) {
  return prisma.group.create({
    data: {
      id: randomId(),
      name: groupFormValues.name,
      information: groupFormValues.information,
      currency: groupFormValues.currency,
      currencyCode: groupFormValues.currencyCode,
      participants: {
        createMany: {
          data: groupFormValues.participants.map(({ name }) => ({
            id: randomId(),
            name,
          })),
        },
      },
    },
    include: { participants: true },
  })
}

export async function createExpense(
  expenseFormValues: ExpenseFormValues,
  groupId: string,
  participantId?: string,
  // The expense form mints the id up front so the split it previews is the
  // one the saved expense gets (the id seeds who takes the leftover minor
  // unit, see `getExpenseShares`).
  expenseId: string = randomId(),
): Promise<Expense> {
  const group = await getGroup(groupId)
  if (!group) throw new Error(`Invalid group ID: ${groupId}`)

  for (const participant of [
    expenseFormValues.paidBy,
    ...expenseFormValues.paidFor.map((p) => p.participant),
  ]) {
    if (!group.participants.some((p) => p.id === participant))
      throw new Error(`Invalid participant ID: ${participant}`)
  }
  await checkCategory(expenseFormValues.category, groupId)

  await logActivity(groupId, ActivityType.CREATE_EXPENSE, {
    participantId,
    expenseId,
    data: expenseFormValues.title,
  })

  const isCreateRecurrence =
    expenseFormValues.recurrenceRule !== RecurrenceRule.NONE
  const recurringExpenseLinkPayload = createPayloadForNewRecurringExpenseLink(
    expenseFormValues.recurrenceRule as RecurrenceRule,
    expenseFormValues.expenseDate,
    groupId,
  )

  return prisma.expense.create({
    data: {
      id: expenseId,
      groupId,
      expenseDate: expenseFormValues.expenseDate,
      categoryId: expenseFormValues.category,
      amount: expenseFormValues.amount,
      originalAmount: expenseFormValues.originalAmount,
      originalCurrency: expenseFormValues.originalCurrency,
      conversionRate: expenseFormValues.conversionRate,
      title: expenseFormValues.title,
      paidById: expenseFormValues.paidBy,
      splitMode: expenseFormValues.splitMode,
      recurrenceRule: expenseFormValues.recurrenceRule,
      recurringExpenseLink: {
        ...(isCreateRecurrence
          ? {
              create: recurringExpenseLinkPayload,
            }
          : {}),
      },
      paidFor: {
        createMany: {
          data: expenseFormValues.paidFor.map((paidFor) => ({
            participantId: paidFor.participant,
            shares: paidFor.shares,
          })),
        },
      },
      isReimbursement: expenseFormValues.isReimbursement,
      documents: {
        createMany: {
          data: expenseFormValues.documents.map((doc) => ({
            id: randomId(),
            url: doc.url,
            width: doc.width,
            height: doc.height,
          })),
        },
      },
      notes: expenseFormValues.notes,
    },
  })
}

export async function deleteExpense(
  groupId: string,
  expenseId: string,
  participantId?: string,
) {
  const existingExpense = await getExpense(groupId, expenseId)
  // Limited to the group, as is reading the expense. Nothing to do if there is
  // no such expense, which someone else may just have deleted.
  const { count } = await prisma.expense.deleteMany({
    where: { id: expenseId, groupId },
  })
  if (count === 0) return

  await logActivity(groupId, ActivityType.DELETE_EXPENSE, {
    participantId,
    expenseId,
    data: existingExpense?.title,
  })
}

// Instead of deleting a group and all its data right away, it is scheduled for
// deletion, and can be restored during this grace period. Once it is over, the
// group is purged by src/lib/group-deletion.ts.
const GROUP_DELETION_GRACE_PERIOD_MS = 30 * 24 * 60 * 60 * 1000

export async function scheduleGroupDeletion(
  groupId: string,
  groupName: string,
  participantId?: string,
) {
  // A single conditional update, so that two concurrent requests cannot both
  // succeed, nor push the deletion date back.
  const { count } = await prisma.group.updateMany({
    where: { id: groupId, name: groupName, deleteAt: null },
    data: { deleteAt: new Date(Date.now() + GROUP_DELETION_GRACE_PERIOD_MS) },
  })
  if (count === 0) {
    const group = await getGroup(groupId)
    if (!group) throw new Error('Invalid group ID')
    if (group.deleteAt)
      throw new Error('Group is already scheduled for deletion')
    throw new Error('Group name does not match')
  }

  await logActivity(groupId, ActivityType.SCHEDULE_GROUP_DELETION, {
    participantId,
  })
}

export async function restoreGroup(groupId: string, participantId?: string) {
  // Once its deletion date has passed, the group may be being purged: it can
  // no longer be restored.
  const { count } = await prisma.group.updateMany({
    where: { id: groupId, deleteAt: { gt: new Date() } },
    data: { deleteAt: null },
  })
  if (count === 0)
    throw new Error(
      'Group is not scheduled for deletion, or can no longer be restored',
    )

  await logActivity(groupId, ActivityType.RESTORE_GROUP, { participantId })
}

export async function getGroupExpensesParticipants(groupId: string) {
  const [payers, paidFor] = await Promise.all([
    prisma.expense.findMany({
      where: { groupId },
      distinct: ['paidById'],
      select: { paidById: true },
    }),
    prisma.expensePaidFor.findMany({
      where: { expense: { groupId } },
      distinct: ['participantId'],
      select: { participantId: true },
    }),
  ])

  return Array.from(
    new Set([
      ...payers.map((expense) => expense.paidById),
      ...paidFor.map((row) => row.participantId),
    ]),
  )
}

export async function getGroups(groupIds: string[]) {
  return (
    await prisma.group.findMany({
      where: { id: { in: groupIds } },
      include: { _count: { select: { participants: true } } },
    })
  ).map((group) => ({
    ...group,
    createdAt: group.createdAt.toISOString(),
  }))
}

export async function updateExpense(
  groupId: string,
  expenseId: string,
  expenseFormValues: ExpenseFormValues,
  participantId?: string,
) {
  const group = await getGroup(groupId)
  if (!group) throw new Error(`Invalid group ID: ${groupId}`)

  const existingExpense = await getExpense(groupId, expenseId)
  if (!existingExpense) throw new Error(`Invalid expense ID: ${expenseId}`)

  for (const participant of [
    expenseFormValues.paidBy,
    ...expenseFormValues.paidFor.map((p) => p.participant),
  ]) {
    if (!group.participants.some((p) => p.id === participant))
      throw new Error(`Invalid participant ID: ${participant}`)
  }
  if (expenseFormValues.category !== existingExpense.categoryId)
    await checkCategory(expenseFormValues.category, existingExpense.groupId)

  await logActivity(groupId, ActivityType.UPDATE_EXPENSE, {
    participantId,
    expenseId,
    data: expenseFormValues.title,
  })

  const isDeleteRecurrenceExpenseLink =
    existingExpense.recurrenceRule !== RecurrenceRule.NONE &&
    expenseFormValues.recurrenceRule === RecurrenceRule.NONE &&
    // Delete the existing RecurrenceExpenseLink only if it has not been acted upon yet
    existingExpense.recurringExpenseLink?.nextExpenseCreatedAt === null

  const expenseDateChanged =
    existingExpense.expenseDate.getUTCFullYear() !==
      expenseFormValues.expenseDate.getUTCFullYear() ||
    existingExpense.expenseDate.getUTCMonth() !==
      expenseFormValues.expenseDate.getUTCMonth() ||
    existingExpense.expenseDate.getUTCDate() !==
      expenseFormValues.expenseDate.getUTCDate()
  const isUpdateRecurrenceExpenseLink =
    existingExpense.recurringExpenseLink?.nextExpenseCreatedAt === null &&
    expenseFormValues.recurrenceRule !== RecurrenceRule.NONE &&
    (existingExpense.recurrenceRule !== expenseFormValues.recurrenceRule ||
      expenseDateChanged)
  const isCreateRecurrenceExpenseLink =
    existingExpense.recurrenceRule === RecurrenceRule.NONE &&
    expenseFormValues.recurrenceRule !== RecurrenceRule.NONE &&
    // Create a new RecurrenceExpenseLink only if one does not already exist for the expense
    existingExpense.recurringExpenseLink === null

  const newRecurringExpenseLink = createPayloadForNewRecurringExpenseLink(
    expenseFormValues.recurrenceRule as RecurrenceRule,
    expenseFormValues.expenseDate,
    groupId,
  )

  const updatedAnchorDay = usesAnchorDay(expenseFormValues.recurrenceRule)
    ? expenseFormValues.expenseDate.getUTCDate()
    : null
  const updatedRecurrenceExpenseLinkNextExpenseDate = nextRecurringDate(
    expenseFormValues.recurrenceRule,
    expenseFormValues.expenseDate,
    updatedAnchorDay,
  )

  return prisma.expense.update({
    where: { id: expenseId },
    data: {
      expenseDate: expenseFormValues.expenseDate,
      amount: expenseFormValues.amount,
      originalAmount: expenseFormValues.originalAmount,
      originalCurrency: expenseFormValues.originalCurrency,
      conversionRate: expenseFormValues.conversionRate,
      title: expenseFormValues.title,
      categoryId: expenseFormValues.category,
      paidById: expenseFormValues.paidBy,
      splitMode: expenseFormValues.splitMode,
      recurrenceRule: expenseFormValues.recurrenceRule,
      paidFor: {
        create: expenseFormValues.paidFor
          .filter(
            (p) =>
              !existingExpense.paidFor.some(
                (pp) => pp.participantId === p.participant,
              ),
          )
          .map((paidFor) => ({
            participantId: paidFor.participant,
            shares: paidFor.shares,
          })),
        update: expenseFormValues.paidFor.map((paidFor) => ({
          where: {
            expenseId_participantId: {
              expenseId,
              participantId: paidFor.participant,
            },
          },
          data: {
            shares: paidFor.shares,
          },
        })),
        deleteMany: existingExpense.paidFor.filter(
          (paidFor) =>
            !expenseFormValues.paidFor.some(
              (pf) => pf.participant === paidFor.participantId,
            ),
        ),
      },
      recurringExpenseLink: {
        ...(isCreateRecurrenceExpenseLink
          ? {
              create: newRecurringExpenseLink,
            }
          : {}),
        ...(isUpdateRecurrenceExpenseLink
          ? {
              update: {
                nextExpenseDate: updatedRecurrenceExpenseLinkNextExpenseDate,
                anchorDay: updatedAnchorDay,
              },
            }
          : {}),
        delete: isDeleteRecurrenceExpenseLink,
      },
      isReimbursement: expenseFormValues.isReimbursement,
      documents: {
        connectOrCreate: expenseFormValues.documents.map((doc) => ({
          create: doc,
          where: { id: doc.id },
        })),
        deleteMany: existingExpense.documents
          .filter(
            (existingDoc) =>
              !expenseFormValues.documents.some(
                (doc) => doc.id === existingDoc.id,
              ),
          )
          .map((doc) => ({
            id: doc.id,
          })),
      },
      notes: expenseFormValues.notes,
    },
  })
}

/**
 * `removedParticipantIds` are the participants the user removed. Someone else
 * may have added others since the user opened the form: those are missing from
 * its values too, but must stay. A page loaded before this was sent leaves it
 * out, and every participant missing from the values is then taken as removed.
 *
 * Either way, participants with expenses are kept: deleting them would delete
 * these expenses along with them.
 */
export async function updateGroup(
  groupId: string,
  groupFormValues: GroupFormValues,
  participantId?: string,
  removedParticipantIds?: string[],
) {
  const existingGroup = await getGroup(groupId)
  if (!existingGroup) throw new Error('Invalid group ID')

  const idsToDelete = existingGroup.participants
    .map(({ id }) => id)
    .filter(
      (id) =>
        !groupFormValues.participants.some((p) => p.id === id) &&
        (removedParticipantIds?.includes(id) ?? true),
    )

  await logActivity(groupId, ActivityType.UPDATE_GROUP, { participantId })

  return prisma.$transaction(async (transaction) => {
    if (idsToDelete.length > 0) {
      // Makes an expense being added for one of them wait, so that none can
      // appear between checking for expenses and deleting.
      await transaction.$queryRaw`
        SELECT "id" FROM "Participant"
        WHERE "groupId" = ${groupId} AND "id" IN (${Prisma.join(idsToDelete)})
        ORDER BY "id" FOR UPDATE`
      await transaction.participant.deleteMany({
        where: {
          groupId,
          id: { in: idsToDelete },
          expensesPaidBy: { none: {} },
          expensesPaidFor: { none: {} },
        },
      })
    }

    return transaction.group.update({
      where: { id: groupId },
      include: { participants: true },
      data: {
        name: groupFormValues.name,
        information: groupFormValues.information,
        currency: groupFormValues.currency,
        currencyCode: groupFormValues.currencyCode,
        participants: {
          updateMany: groupFormValues.participants
            .filter((participant) => participant.id !== undefined)
            .map((participant) => ({
              where: { id: participant.id },
              data: {
                name: participant.name,
              },
            })),
          createMany: {
            data: groupFormValues.participants
              .filter((participant) => participant.id === undefined)
              .map((participant) => ({
                id: randomId(),
                name: participant.name,
              })),
          },
        },
      },
    })
  })
}

export async function getGroup(groupId: string) {
  return prisma.group.findUnique({
    where: { id: groupId },
    include: { participants: true },
  })
}

const categorySelect = {
  id: true,
  grouping: true,
  name: true,
} satisfies Prisma.CategorySelect

/** Matches the built-in categories, and those of the given group only. */
const availableTo = (groupId?: string): Prisma.CategoryWhereInput => ({
  OR: [
    { groupId: null },
    // `equals`, as server actions pass on whatever they are called with: an
    // object given in place of an id is then rejected, not taken as a filter.
    ...(groupId ? [{ groupId: { equals: groupId } }] : []),
  ],
})

/**
 * Returns the built-in categories, followed by those the given group added.
 * Without a group, there are only the former: the names a group typed must
 * never reach another one.
 */
export async function getCategories(groupId?: string) {
  return prisma.category.findMany({
    select: categorySelect,
    where: availableTo(groupId),
    orderBy: { id: 'asc' },
  })
}

/**
 * Adds a category for a group only. If the group already has one with the same
 * name but for its case and accents, or if a built-in one is named so, returns
 * that one instead.
 */
export async function createCategory(groupId: string, name: string) {
  return prisma.$transaction(async (transaction) => {
    // Makes simultaneous requests for the same group wait for each other, so
    // that each sees what the previous one added. This lock does not hold up
    // adding expenses.
    const groups = await transaction.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Group" WHERE "id" = ${groupId} FOR NO KEY UPDATE`
    if (groups.length === 0)
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Group not found' })

    const categories = await transaction.category.findMany({
      select: categorySelect,
      where: availableTo(groupId),
      orderBy: { id: 'asc' },
    })
    const key = getCategoryNameKey(name)
    const existing = categories.find(
      (category) => getCategoryNameKey(category.name) === key,
    )
    if (existing) return existing

    const customCount = categories.filter(
      ({ grouping }) => grouping === CUSTOM_GROUPING,
    ).length
    if (customCount >= MAX_CUSTOM_CATEGORIES)
      throw new TRPCError({
        code: 'PRECONDITION_FAILED',
        message: `A group can add up to ${MAX_CUSTOM_CATEGORIES} categories`,
      })

    return transaction.category.create({
      select: categorySelect,
      data: { grouping: CUSTOM_GROUPING, name, groupId },
    })
  })
}

const builtInCategoryIds = new Set<number>(builtInCategories.map(([id]) => id))

/** Throws unless expenses of the group can have this category. */
async function checkCategory(categoryId: number, groupId: string) {
  if (builtInCategoryIds.has(categoryId)) return
  const category = await prisma.category.findFirst({
    select: { id: true },
    where: { id: categoryId, ...availableTo(groupId) },
  })
  if (!category) throw new Error(`Invalid category ID: ${categoryId}`)
}

const CATEGORY_HISTORY_SIZE = 500

/**
 * Returns the id of the category that suits the title of a new expense, from
 * the past expenses of the group, or else the names of the categories it added,
 * or else keywords, or null.
 */
export async function getSuggestedCategoryId(groupId: string, title: string) {
  const [pastExpenses, customCategories] = await Promise.all([
    prisma.expense.findMany({
      select: { title: true, categoryId: true },
      where: {
        groupId,
        isReimbursement: false,
        // General is the default, so it does not tell what the user would
        // choose, and Payment is for reimbursements.
        categoryId: { notIn: [0, 1] },
      },
      orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
      take: CATEGORY_HISTORY_SIZE,
    }),
    prisma.category.findMany({
      select: { id: true, name: true },
      where: { groupId },
    }),
  ])
  return suggestCategory(title, pastExpenses, customCategories)
}

/** What the list shows of an expense. */
const listedExpenseSelect = {
  amount: true,
  category: { select: categorySelect },
  createdAt: true,
  expenseDate: true,
  id: true,
  isReimbursement: true,
  originalAmount: true,
  originalCurrency: true,
  paidBy: { select: { id: true, name: true } },
  paidFor: {
    select: {
      participant: { select: { id: true, name: true } },
      shares: true,
    },
  },
  splitMode: true,
  recurrenceRule: true,
  title: true,
  _count: { select: { documents: true } },
} satisfies Prisma.ExpenseSelect

export async function getGroupExpenses(
  groupId: string,
  options?: {
    offset?: number
    length?: number
    filter?: string
    /** `YYYY-MM` */
    month?: string
  },
) {
  await createRecurringExpenses()

  return prisma.expense.findMany({
    select: listedExpenseSelect,
    where: {
      groupId,
      expenseDate: options?.month ? getMonthRange(options.month) : undefined,
      // Search matches the title or the notes (#601).
      OR: options?.filter
        ? [
            { title: { contains: options.filter, mode: 'insensitive' } },
            { notes: { contains: options.filter, mode: 'insensitive' } },
          ]
        : undefined,
    },
    orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
    skip: options && options.offset,
    take: options && options.length,
  })
}

const CLOSEST_EXPENSES_COUNT = 10

/**
 * Returns the expenses of a group whose amounts are the closest to `amount`,
 * nearest first, then newest first. Signs are ignored: an income of 5 is as
 * close to 5 as an expense of 5.
 *
 * Unlike the other readers, this does not create the recurring expenses that are
 * due: it is loaded along with `getGroupExpenses`, which does.
 */
export async function getClosestExpenses(groupId: string, amount: number) {
  const newestFirst = [
    { expenseDate: 'desc' },
    { createdAt: 'desc' },
    { id: 'asc' },
  ] satisfies Prisma.ExpenseOrderByWithRelationInput[]

  // The closest ones above and below, among expenses then among incomes. The
  // closest ones overall are necessarily in there.
  const candidates = await Promise.all(
    (
      [
        [{ gte: amount }, 'asc'],
        [{ gte: 0, lt: amount }, 'desc'],
        [{ lte: -amount }, 'desc'],
        [{ gt: -amount, lt: 0 }, 'asc'],
      ] as const
    ).map(([range, direction]) =>
      prisma.expense.findMany({
        select: { id: true, amount: true, expenseDate: true, createdAt: true },
        where: { groupId, amount: range },
        orderBy: [{ amount: direction }, ...newestFirst],
        take: CLOSEST_EXPENSES_COUNT,
      }),
    ),
  )

  const distance = (expense: { amount: number }) =>
    Math.abs(Math.abs(expense.amount) - amount)
  const closestIds = candidates
    .flat()
    .sort(
      (a, b) =>
        distance(a) - distance(b) ||
        b.expenseDate.getTime() - a.expenseDate.getTime() ||
        b.createdAt.getTime() - a.createdAt.getTime() ||
        (a.id < b.id ? -1 : 1),
    )
    .slice(0, CLOSEST_EXPENSES_COUNT)
    .map(({ id }) => id)

  const expenses = await prisma.expense.findMany({
    select: listedExpenseSelect,
    where: { groupId, id: { in: closestIds } },
  })
  return expenses.sort(
    (a, b) => closestIds.indexOf(a.id) - closestIds.indexOf(b.id),
  )
}

/**
 * Returns the months a group has expenses in, newest first, with what was spent
 * in each. The database adds up every day and only the days are read, as Prisma
 * cannot group by a part of a date.
 */
export async function getGroupExpenseMonths(
  groupId: string,
): Promise<ExpenseMonth[]> {
  await createRecurringExpenses()

  const subtotals = await prisma.expense.groupBy({
    by: ['expenseDate', 'isReimbursement'],
    where: { groupId },
    _sum: { amount: true },
    _count: { _all: true },
  })

  return getExpenseMonths(
    subtotals.map(({ expenseDate, isReimbursement, _sum, _count }) => ({
      expenseDate,
      isReimbursement,
      amount: _sum.amount ?? 0,
      count: _count._all,
    })),
  )
}

export async function getGroupExpenseCount(groupId: string) {
  return prisma.expense.count({ where: { groupId } })
}

/**
 * Returns the currently active recurring expenses of a group: the latest frame
 * of every ongoing recurring series. Each materialized frame keeps its own
 * `recurringExpenseLink`, but only the current frame's link is still "open"
 * (`nextExpenseCreatedAt` is null) — past frames have it set once their
 * successor is created (see `createRecurringExpenses`). Filtering on the open
 * link ensures a single subscription is counted only once. Used for recurring
 * stats (#508).
 */
export async function getActiveRecurringExpenses(groupId: string) {
  await createRecurringExpenses()

  return prisma.expense.findMany({
    select: {
      id: true,
      title: true,
      amount: true,
      category: true,
      recurrenceRule: true,
      isReimbursement: true,
    },
    where: {
      groupId,
      isReimbursement: false,
      recurrenceRule: { not: RecurrenceRule.NONE },
      recurringExpenseLink: { is: { nextExpenseCreatedAt: null } },
    },
    orderBy: { amount: 'desc' },
  })
}

/** Returns the expense, or null if the given group has no such expense. */
export async function getExpense(groupId: string, expenseId: string) {
  return prisma.expense.findUnique({
    where: { id: expenseId, groupId },
    include: {
      paidBy: true,
      paidFor: true,
      category: true,
      documents: true,
      recurringExpenseLink: true,
    },
  })
}

export async function getActivities(
  groupId: string,
  options?: { offset?: number; length?: number },
) {
  const activities = await prisma.activity.findMany({
    where: { groupId },
    orderBy: [{ time: 'desc' }],
    skip: options?.offset,
    take: options?.length,
  })

  const expenseIds = activities
    .map((activity) => activity.expenseId)
    .filter(Boolean)
  const expenses = await prisma.expense.findMany({
    where: {
      groupId,
      id: { in: expenseIds },
    },
  })

  return activities.map((activity) => ({
    ...activity,
    expense:
      activity.expenseId !== null
        ? expenses.find((expense) => expense.id === activity.expenseId)
        : undefined,
  }))
}

export async function logActivity(
  groupId: string,
  activityType: ActivityType,
  extra?: { participantId?: string; expenseId?: string; data?: string },
) {
  return prisma.activity.create({
    data: {
      id: randomId(),
      groupId,
      activityType,
      ...extra,
    },
  })
}

async function createRecurringExpenses() {
  const localDate = new Date() // Current local date
  const utcDateFromLocal = new Date(
    Date.UTC(
      localDate.getUTCFullYear(),
      localDate.getUTCMonth(),
      localDate.getUTCDate(),
      // More precision beyond date is required to ensure that recurring Expenses are created within <most precises unit> of when expected
      localDate.getUTCHours(),
      localDate.getUTCMinutes(),
    ),
  )

  const recurringExpenseLinksWithExpensesToCreate =
    await prisma.recurringExpenseLink.findMany({
      where: {
        nextExpenseCreatedAt: null,
        nextExpenseDate: {
          lte: utcDateFromLocal,
        },
      },
      include: {
        currentFrameExpense: {
          include: {
            paidBy: true,
            paidFor: true,
            category: true,
            documents: true,
          },
        },
      },
    })

  for (const recurringExpenseLink of recurringExpenseLinksWithExpensesToCreate) {
    let newExpenseDate = recurringExpenseLink.nextExpenseDate

    let currentExpenseRecord = recurringExpenseLink.currentFrameExpense
    let currentReccuringExpenseLinkId = recurringExpenseLink.id
    const anchorDay =
      recurringExpenseLink.anchorDay ??
      (usesAnchorDay(currentExpenseRecord.recurrenceRule)
        ? currentExpenseRecord.expenseDate.getUTCDate()
        : null)

    while (newExpenseDate < utcDateFromLocal) {
      const recurrenceRule = currentExpenseRecord.recurrenceRule

      if (recurrenceRule === null || recurrenceRule === RecurrenceRule.NONE)
        break

      const newExpenseId = randomId()
      const newRecurringExpenseLinkId = randomId()

      const newRecurringExpenseNextExpenseDate = nextRecurringDate(
        recurrenceRule,
        newExpenseDate,
        anchorDay,
      )

      const {
        category,
        paidBy,
        paidFor,
        documents,
        ...destructeredCurrentExpenseRecord
      } = currentExpenseRecord

      // Use a transacton to ensure that the only one expense is created for the RecurringExpenseLink
      // just in case two clients are processing the same RecurringExpenseLink at the same time
      const newExpense = await prisma
        .$transaction(async (transaction) => {
          const newExpense = await transaction.expense.create({
            data: {
              ...destructeredCurrentExpenseRecord,
              categoryId: currentExpenseRecord.categoryId,
              paidById: currentExpenseRecord.paidById,
              paidFor: {
                createMany: {
                  data: currentExpenseRecord.paidFor.map((paidFor) => ({
                    participantId: paidFor.participantId,
                    shares: paidFor.shares,
                  })),
                },
              },
              documents: {
                createMany: {
                  data: currentExpenseRecord.documents.map(
                    (documentRecord) => ({
                      id: randomId(),
                      url: documentRecord.url,
                      width: documentRecord.width,
                      height: documentRecord.height,
                    }),
                  ),
                },
              },
              id: newExpenseId,
              expenseDate: newExpenseDate,
              recurringExpenseLink: {
                create: {
                  groupId: currentExpenseRecord.groupId,
                  id: newRecurringExpenseLinkId,
                  nextExpenseDate: newRecurringExpenseNextExpenseDate,
                  anchorDay,
                },
              },
            },
            // Ensure that the same information is available on the returned record that was created
            include: {
              paidFor: true,
              documents: true,
              category: true,
              paidBy: true,
            },
          })

          // Mark the RecurringExpenseLink as being "completed" since the new Expense was created
          // if an expense hasn't been created for this RecurringExpenseLink yet
          await transaction.recurringExpenseLink.update({
            where: {
              id: currentReccuringExpenseLinkId,
              nextExpenseCreatedAt: null,
            },
            data: {
              nextExpenseCreatedAt: newExpense.createdAt,
              anchorDay,
            },
          })

          return newExpense
        })
        .catch(() => {
          console.error(
            'Failed to created recurringExpense for expenseId: %s',
            currentExpenseRecord.id,
          )
          return null
        })

      // If the new expense failed to be created, break out of the while-loop
      if (newExpense === null) break

      // Set the values for the next iteration of the for-loop in case multiple recurring Expenses need to be created
      currentExpenseRecord = newExpense
      currentReccuringExpenseLinkId = newRecurringExpenseLinkId
      newExpenseDate = newRecurringExpenseNextExpenseDate
    }
  }
}

function createPayloadForNewRecurringExpenseLink(
  recurrenceRule: RecurrenceRule,
  priorDateToNextRecurrence: Date,
  groupId: String,
): RecurringExpenseLink {
  const anchorDay = usesAnchorDay(recurrenceRule)
    ? priorDateToNextRecurrence.getUTCDate()
    : null
  const nextExpenseDate = nextRecurringDate(
    recurrenceRule,
    priorDateToNextRecurrence,
    anchorDay,
  )

  const recurringExpenseLinkId = randomId()
  const recurringExpenseLinkPayload = {
    id: recurringExpenseLinkId,
    groupId: groupId,
    nextExpenseDate: nextExpenseDate,
    anchorDay,
  }

  return recurringExpenseLinkPayload as RecurringExpenseLink
}
