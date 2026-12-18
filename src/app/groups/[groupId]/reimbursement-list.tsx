import { Button } from '@/components/ui/button'
import { Participant } from '@/generated/prisma/browser'
import { Reimbursement } from '@/lib/balances'
import { Currency } from '@/lib/currency'
import { formatCurrency } from '@/lib/utils'
import { ArrowRight } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'

type Props = {
  reimbursements: Reimbursement[]
  participants: Participant[]
  currency: Currency
  groupId: string
}

export function ReimbursementList({
  reimbursements,
  participants,
  currency,
  groupId,
}: Props) {
  const locale = useLocale()
  const t = useTranslations('Balances.Reimbursements')
  if (reimbursements.length === 0) {
    return <p className="text-sm pb-6">{t('noImbursements')}</p>
  }

  const getParticipant = (id: string) => participants.find((p) => p.id === id)
  return (
    <div>
      {reimbursements.map((reimbursement, index) => {
        const from = getParticipant(reimbursement.from)?.name ?? ''
        const to = getParticipant(reimbursement.to)?.name ?? ''
        return (
          <div
            className="flex flex-col gap-2 py-3 border-b border-border last:border-b-0 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
            key={index}
            data-testid="reimbursement-row"
            data-from={from}
            data-to={to}
          >
            {/* Names wrap rather than truncate: who owes whom is the point of
                this list. The arrow stays with the payee when they wrap. */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm min-w-0">
              <span className="font-semibold min-w-0 break-words">{from}</span>
              <span className="flex items-center gap-2 min-w-0">
                <ArrowRight className="h-3.5 w-3.5 text-muted-foreground shrink-0 rtl:rotate-180" />
                <span className="font-semibold text-primary min-w-0 break-words">
                  {to}
                </span>
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 shrink-0">
              <span className="tabular-nums font-bold text-sm">
                {formatCurrency(currency, reimbursement.amount, locale)}
              </span>
              <Button size="sm" variant="outline" asChild>
                <Link
                  href={`/groups/${groupId}/expenses/create?reimbursement=yes&from=${reimbursement.from}&to=${reimbursement.to}&amount=${reimbursement.amount}`}
                >
                  {t('markAsPaid')}
                </Link>
              </Button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
