'use client'

import { ActiveUserBalance } from '@/app/groups/[groupId]/expenses/active-user-balance'
import { CategoryIcon } from '@/app/groups/[groupId]/expenses/category-icon'
import { DocumentsCount } from '@/app/groups/[groupId]/expenses/documents-count'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Locale } from '@/i18n/request'
import { getGroupExpenses } from '@/lib/api'
import { Currency, getCurrency } from '@/lib/currency'
import { cn, formatCurrency, formatDateOnly } from '@/lib/utils'
import { ChevronRight } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Fragment } from 'react'

export type Expense = Awaited<ReturnType<typeof getGroupExpenses>>[number]

function Participants({
  expense,
  participantCount,
}: {
  expense: Expense
  participantCount: number
}) {
  const t = useTranslations('ExpenseCard')
  const key = expense.amount > 0 ? 'paidBy' : 'receivedBy'
  const paidFor =
    expense.paidFor.length == participantCount && participantCount >= 4 ? (
      <strong>{t('everyone')}</strong>
    ) : (
      expense.paidFor.map((paidFor, index) => (
        <Fragment key={index}>
          {index !== 0 && <>, </>}
          <strong>{paidFor.participant.name}</strong>
        </Fragment>
      ))
    )

  const participants = t.rich(key, {
    strong: (chunks) => <strong>{chunks}</strong>,
    paidBy: expense.paidBy.name,
    paidFor: () => paidFor,
    forCount: expense.paidFor.length,
  })
  return <>{participants}</>
}

function AmountDifference({
  difference,
  currency,
}: {
  difference: number
  currency: Currency
}) {
  const t = useTranslations('ExpenseCard')
  const locale = useLocale()

  if (difference === 0)
    return (
      <Badge className="bg-accent text-accent-foreground hover:bg-accent whitespace-nowrap">
        {t('exactMatch')}
      </Badge>
    )

  return (
    <div className="text-xs text-muted-foreground tabular-nums whitespace-nowrap">
      {t(difference > 0 ? 'amountMore' : 'amountLess', {
        amount: formatCurrency(currency, Math.abs(difference), locale),
      })}
    </div>
  )
}

type Props = {
  expense: Expense
  currency: Currency
  groupId: string
  participantCount: number
  /** For lists that do not have the expenses under their day. */
  showDate?: boolean
  /** Shows how the amount compares to this one, in minor units. */
  comparedAmount?: number
}

export function ExpenseCard({
  expense,
  currency,
  groupId,
  participantCount,
  showDate = false,
  comparedAmount,
}: Props) {
  const router = useRouter()
  const locale = useLocale() as Locale

  const originalAmount =
    expense.originalAmount != null &&
    expense.originalCurrency &&
    expense.originalCurrency !== currency.code
      ? formatCurrency(
          getCurrency(expense.originalCurrency, locale),
          expense.originalAmount,
          locale,
        )
      : null

  return (
    <div
      key={expense.id}
      data-testid="expense-card"
      data-expense-id={expense.id}
      className={cn(
        'flex justify-between sm:mx-6 px-4 sm:rounded-lg sm:pr-2 sm:pl-4 py-4 text-sm cursor-pointer hover:bg-primary/10 gap-1 items-stretch',
        expense.isReimbursement && 'italic',
      )}
      onClick={() => {
        router.push(`/groups/${groupId}/expenses/${expense.id}/edit`)
      }}
    >
      <CategoryIcon
        category={expense.category}
        className="w-4 h-4 mr-2 mt-0.5 shrink-0 text-muted-foreground"
      />
      <div className="flex-1 min-w-0 break-words">
        <div className={cn('mb-1', expense.isReimbursement && 'italic')}>
          {expense.title}
        </div>
        <div className="text-xs text-muted-foreground">
          {showDate && (
            <>
              {formatDateOnly(expense.expenseDate, locale, {
                dateStyle: 'medium',
              })}
              {' · '}
            </>
          )}
          <Participants expense={expense} participantCount={participantCount} />
        </div>
        <div className="text-xs text-muted-foreground">
          <ActiveUserBalance {...{ groupId, currency, expense }} />
        </div>
      </div>
      <div className="flex flex-col justify-between items-end shrink-0">
        <div
          className={cn(
            'tabular-nums whitespace-nowrap',
            expense.isReimbursement ? 'italic' : 'font-bold',
          )}
        >
          {formatCurrency(currency, expense.amount, locale)}
        </div>
        {originalAmount && (
          <div className="text-xs text-muted-foreground tabular-nums whitespace-nowrap">
            {originalAmount}
          </div>
        )}
        {comparedAmount !== undefined && (
          <AmountDifference
            // An income is stored as a negative amount.
            difference={Math.abs(expense.amount) - comparedAmount}
            currency={currency}
          />
        )}
        <div className="text-xs text-muted-foreground">
          <DocumentsCount count={expense._count.documents} />
        </div>
      </div>
      <Button
        size="icon"
        variant="link"
        className="self-center hidden sm:flex"
        asChild
      >
        <Link href={`/groups/${groupId}/expenses/${expense.id}/edit`}>
          <ChevronRight className="w-4 h-4" />
        </Link>
      </Button>
    </div>
  )
}
