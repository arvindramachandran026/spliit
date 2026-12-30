'use client'

import {
  Expense,
  ExpenseCard,
} from '@/app/groups/[groupId]/expenses/expense-card'
import { useToggledMonths } from '@/app/groups/[groupId]/expenses/open-months'
import { Button } from '@/components/ui/button'
import { SearchBar } from '@/components/ui/search-bar'
import { Skeleton } from '@/components/ui/skeleton'
import {
  ExpenseMonth,
  formatDayOfMonth,
  formatMonth,
  getDefaultOpenMonth,
  getRelativeDay,
  groupExpensesByDay,
  groupExpensesByMonth,
} from '@/lib/date-groups'
import { cn, formatCurrency, getCurrencyFromGroup } from '@/lib/utils'
import { trpc } from '@/trpc/client'
import dayjs from 'dayjs'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'
import {
  forwardRef,
  ReactNode,
  useEffect,
  useId,
  useMemo,
  useState,
} from 'react'
import { useInView } from 'react-intersection-observer'
import { useDebounce } from 'use-debounce'
import { useCurrentGroup } from '../current-group-context'

const PAGE_SIZE = 20

export function ExpenseList() {
  const { groupId, group } = useCurrentGroup()
  const [searchText, setSearchText] = useState('')
  const [debouncedSearchText] = useDebounce(searchText, 300)

  const participants = group?.participants

  useEffect(() => {
    if (!participants) return

    const activeUser = localStorage.getItem('newGroup-activeUser')
    const newUser = localStorage.getItem(`${groupId}-newUser`)
    if (activeUser || newUser) {
      localStorage.removeItem('newGroup-activeUser')
      localStorage.removeItem(`${groupId}-newUser`)
      if (activeUser === 'None') {
        localStorage.setItem(`${groupId}-activeUser`, 'None')
      } else {
        const userId = participants.find(
          (p) => p.name === (activeUser || newUser),
        )?.id
        if (userId) {
          localStorage.setItem(`${groupId}-activeUser`, userId)
        }
      }
    }
  }, [groupId, participants])

  return (
    <>
      <SearchBar
        maxLength={200}
        onValueChange={(value) => setSearchText(value)}
      />
      <ExpenseListForSearch
        key={groupId}
        groupId={groupId}
        searchText={debouncedSearchText}
      />
    </>
  )
}

const ExpenseListForSearch = ({
  groupId,
  searchText,
}: {
  groupId: string
  searchText: string
}) => {
  const utils = trpc.useUtils()
  // Kept here so that it outlives a search even without session storage.
  const { toggledMonths, setMonthOpen } = useToggledMonths(groupId)

  useEffect(() => {
    // Until we use tRPC more widely and can invalidate the cache on expense
    // update, it's easier and safer to invalidate the cache on page load. The
    // months refresh as they mount and their expenses follow, see
    // `ExpenseMonths`: refetching them all from here would run them at once.
    utils.groups.expenses.invalidate(undefined, { refetchType: 'none' })
  }, [utils])

  return searchText ? (
    <SearchResults groupId={groupId} searchText={searchText} />
  ) : (
    <ExpenseMonths
      groupId={groupId}
      toggledMonths={toggledMonths}
      setMonthOpen={setMonthOpen}
    />
  )
}

/** The whole list: a section per month, each loading its own expenses. */
function ExpenseMonths({
  groupId,
  toggledMonths,
  setMonthOpen,
}: {
  groupId: string
  toggledMonths: Record<string, boolean>
  setMonthOpen: (month: string, open: boolean) => void
}) {
  const { group } = useCurrentGroup()
  const { data, isFetching } = trpc.groups.expenses.months.useQuery(
    { groupId },
    { refetchOnMount: 'always' },
  )

  if (!data || !group) return <ExpensesLoading />
  if (data.months.length === 0) return <NoExpenses groupId={groupId} />

  const defaultOpenMonth = getDefaultOpenMonth(
    data.months.map(({ month }) => month),
    dayjs().toDate(),
  )

  return (
    <div>
      {data.months.map((expenseMonth) => (
        <CollapsibleMonth
          key={expenseMonth.month}
          groupId={groupId}
          expenseMonth={expenseMonth}
          open={
            toggledMonths[expenseMonth.month] ??
            expenseMonth.month === defaultOpenMonth
          }
          onOpenChange={(open) => setMonthOpen(expenseMonth.month, open)}
          monthsAreFetching={isFetching}
        />
      ))}
    </div>
  )
}

function CollapsibleMonth({
  groupId,
  expenseMonth: { month, total },
  open,
  onOpenChange,
  monthsAreFetching,
}: {
  groupId: string
  expenseMonth: ExpenseMonth
  open: boolean
  onOpenChange: (open: boolean) => void
  monthsAreFetching: boolean
}) {
  const { group } = useCurrentGroup()
  const locale = useLocale()
  const contentId = useId()
  const Chevron = open ? ChevronDown : ChevronRight

  return (
    <MonthSection month={month}>
      <MonthHeading open={open}>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          className="flex w-full items-center gap-2 px-4 sm:px-6 py-2.5 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-current"
          onClick={(event) => {
            // Closing a month from halfway down would leave the user in the
            // middle of whichever month moves up, so return to its heading.
            const button = event.currentTarget
            const section = button.closest('section')
            const headingIsStuck =
              section &&
              button.getBoundingClientRect().top >
                section.getBoundingClientRect().top + 2
            if (open && headingIsStuck) section.scrollIntoView()
            onOpenChange(!open)
          }}
        >
          <Chevron className="w-4 h-4 shrink-0 rtl:-scale-x-100" />
          <span className="flex-1 min-w-0">{formatMonth(month, locale)}</span>
          {group && (
            <span className="tabular-nums whitespace-nowrap">
              {formatCurrency(getCurrencyFromGroup(group), total, locale)}
            </span>
          )}
        </button>
      </MonthHeading>
      <div id={contentId} hidden={!open}>
        {open && (
          <MonthExpenses
            groupId={groupId}
            month={month}
            monthsAreFetching={monthsAreFetching}
          />
        )}
      </div>
    </MonthSection>
  )
}

function MonthExpenses({
  groupId,
  month,
  monthsAreFetching,
}: {
  groupId: string
  month: string
  monthsAreFetching: boolean
}) {
  const { expenses, loadMore } = usePagedExpenses(
    { groupId, month },
    {
      // Loading the months creates the recurring expenses that are due, so this
      // always runs after them, and again whenever they have been refreshed.
      enabled: !monthsAreFetching,
      staleTime: 0,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    },
  )

  if (!expenses) return <ExpensesLoading />

  return (
    <>
      <ExpenseDays groupId={groupId} expenses={expenses} />
      {loadMore}
    </>
  )
}

/** Matching expenses, whatever their month: nothing to open, and no totals. */
function SearchResults({
  groupId,
  searchText,
}: {
  groupId: string
  searchText: string
}) {
  const locale = useLocale()
  const { expenses, loadMore } = usePagedExpenses({
    groupId,
    filter: searchText,
  })
  const months = useMemo(
    () => (expenses ? groupExpensesByMonth(expenses) : []),
    [expenses],
  )

  if (!expenses) return <ExpensesLoading />
  if (expenses.length === 0) return <NoExpenses groupId={groupId} />

  return (
    <div>
      {months.map(({ month, expenses }) => (
        <MonthSection key={month} month={month}>
          <MonthHeading open>
            <div className="px-4 sm:px-6 py-2.5">
              {formatMonth(month, locale)}
            </div>
          </MonthHeading>
          <ExpenseDays groupId={groupId} expenses={expenses} />
        </MonthSection>
      ))}
      {loadMore}
    </div>
  )
}

/**
 * Loads expenses a page at a time. `loadMore` goes below them: it is a skeleton
 * that loads the next page when scrolled into view, or null after the last one.
 */
function usePagedExpenses(
  input: { groupId: string; month?: string; filter?: string },
  options: {
    enabled?: boolean
    staleTime?: number
    refetchOnWindowFocus?: boolean
    refetchOnReconnect?: boolean
  } = {},
) {
  const { enabled = true } = options
  const { ref, entry } = useInView()
  const { data, dataUpdatedAt, fetchNextPage } =
    trpc.groups.expenses.list.useInfiniteQuery(
      { ...input, limit: PAGE_SIZE },
      { ...options, getNextPageParam: ({ nextCursor }) => nextCursor },
    )
  // Memoised so the expenses are only grouped again when a page arrives, not on
  // every render.
  const expenses = useMemo(
    () => data?.pages.flatMap((page) => page.expenses),
    [data],
  )
  const hasMore = data?.pages.at(-1)?.hasMore ?? false

  useEffect(() => {
    // `cancelRefetch: false` as the pages may be refreshing at that time.
    if (entry?.isIntersecting && hasMore && enabled)
      fetchNextPage({ cancelRefetch: false })
  }, [enabled, entry, fetchNextPage, hasMore])

  return {
    expenses,
    // The key has the skeleton observed anew once a page has arrived, as a page
    // that does not fill the screen leaves it in view.
    loadMore: hasMore ? (
      <ExpensesLoading key={dataUpdatedAt} ref={ref} />
    ) : null,
  }
}

function MonthSection({
  month,
  children,
}: {
  month: string
  children: ReactNode
}) {
  return (
    // Overlaps the previous section by the border both of their headings have.
    <section
      data-testid="expense-month"
      data-month={month}
      className="scroll-mt-16 not-first:-mt-px"
    >
      {children}
    </section>
  )
}

function MonthHeading({
  open,
  children,
}: {
  open: boolean
  children: ReactNode
}) {
  return (
    <h4
      className={cn(
        'sticky top-16 z-10 border-y text-sm font-bold',
        open ? 'bg-primary text-primary-foreground' : 'bg-background',
      )}
    >
      {children}
    </h4>
  )
}

function ExpenseDays({
  groupId,
  expenses,
}: {
  groupId: string
  expenses: Expense[]
}) {
  const { group } = useCurrentGroup()
  const t = useTranslations('Expenses')
  const tDays = useTranslations('Activity.Groups')
  const locale = useLocale()
  const days = useMemo(() => groupExpensesByDay(expenses), [expenses])

  if (!group) return null

  const today = dayjs().toDate()
  const currency = getCurrencyFromGroup(group)

  return days.map(({ day, date, expenses }) => {
    const relativeDay = getRelativeDay(day, today)
    const formattedDate = formatDayOfMonth(date, locale)
    return (
      <div key={day} data-testid="expense-day">
        <h5 className="px-4 sm:px-10 pt-3 text-xs font-bold">
          {relativeDay
            ? t('relativeDay', { day: tDays(relativeDay), date: formattedDate })
            : formattedDate}
        </h5>
        {expenses.map((expense) => (
          <ExpenseCard
            key={expense.id}
            expense={expense}
            currency={currency}
            groupId={groupId}
            participantCount={group.participants.length}
          />
        ))}
      </div>
    )
  })
}

function NoExpenses({ groupId }: { groupId: string }) {
  const t = useTranslations('Expenses')

  return (
    <p className="px-6 text-sm py-6">
      {t('noExpenses')}{' '}
      <Button variant="link" asChild className="-m-4">
        <Link href={`/groups/${groupId}/expenses/create`}>
          {t('createFirst')}
        </Link>
      </Button>
    </p>
  )
}

const ExpensesLoading = forwardRef<HTMLDivElement>((_, ref) => {
  return (
    <div ref={ref}>
      <Skeleton className="mx-4 sm:mx-6 mt-1 mb-2 h-3 w-32 rounded-full" />
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="flex justify-between items-start px-2 sm:px-6 py-4 text-sm gap-2"
        >
          <div className="flex-0 pl-2 pr-1">
            <Skeleton className="h-4 w-4 rounded-full" />
          </div>
          <div className="flex-1 flex flex-col gap-2">
            <Skeleton className="h-4 w-16 rounded-full" />
            <Skeleton className="h-4 w-32 rounded-full" />
          </div>
          <div className="flex-0 flex flex-col gap-2 items-end mr-2 sm:mr-12">
            <Skeleton className="h-4 w-16 rounded-full" />
            <Skeleton className="h-4 w-20 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  )
})
ExpensesLoading.displayName = 'ExpensesLoading'
