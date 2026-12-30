'use client'

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Activity,
  BarChart3,
  Info,
  Receipt,
  Scale,
  Settings,
} from 'lucide-react'
import { useTranslations } from 'next-intl'
import { usePathname, useRouter } from 'next/navigation'
import { ComponentType, startTransition, useEffect, useOptimistic } from 'react'

const TAB_VALUES = [
  'expenses',
  'balances',
  'information',
  'stats',
  'activity',
  'edit',
] as const

type Props = {
  groupId: string
}

export function GroupTabs({ groupId }: Props) {
  const t = useTranslations()
  const pathname = usePathname()
  const currentTab =
    pathname.replace(/\/groups\/[^\/]+\/([^/]+).*/, '$1') || 'expenses'
  // Holds the tapped tab until its navigation settles, then falls back to the
  // pathname by itself, however that navigation ended.
  const [selectedTab, setSelectedTab] = useOptimistic(currentTab)
  const router = useRouter()

  const tabs: {
    value: (typeof TAB_VALUES)[number]
    label: string
    Icon: ComponentType<any>
  }[] = [
    { value: 'expenses', label: t('Expenses.title'), Icon: Receipt },
    { value: 'balances', label: t('Balances.title'), Icon: Scale },
    { value: 'information', label: t('Information.title'), Icon: Info },
    { value: 'stats', label: t('Stats.title'), Icon: BarChart3 },
    { value: 'activity', label: t('Activity.title'), Icon: Activity },
    { value: 'edit', label: t('Settings.title'), Icon: Settings },
  ]

  // Re-run on navigation because prefetched entries expire; Next skips the ones
  // that are still fresh.
  useEffect(() => {
    for (const tab of TAB_VALUES) {
      if (tab !== currentTab) router.prefetch(`/groups/${groupId}/${tab}`)
    }
  }, [router, groupId, currentTab])

  return (
    <Tabs
      value={selectedTab}
      className="[&>*]:border flex-1 min-w-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      onValueChange={(value) => {
        // Radix only calls this when the value differs from `selectedTab`, so
        // tapping the pending tab again does not navigate twice.
        startTransition(() => {
          setSelectedTab(value)
          router.push(`/groups/${groupId}/${value}`)
        })
      }}
    >
      <TabsList className="flex h-11 w-full md:inline-flex md:h-10 md:w-auto">
        {tabs.map(({ value, label, Icon }) => (
          <TabsTrigger
            key={value}
            value={value}
            title={label}
            aria-label={label}
            className="h-full flex-1 gap-2 px-0 md:h-auto md:flex-none md:px-3"
          >
            <Icon className="w-4 h-4" />
            <span className="hidden md:inline">{label}</span>
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}
