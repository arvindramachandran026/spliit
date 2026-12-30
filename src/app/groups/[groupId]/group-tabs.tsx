'use client'

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Activity, BarChart3, Receipt, Scale, Settings } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { usePathname, useRouter } from 'next/navigation'
import { ComponentType, startTransition, useEffect, useOptimistic } from 'react'

const TAB_VALUES = [
  'expenses',
  'balances',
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
  // Holds the path of the tapped tab until its navigation settles, then falls
  // back to the pathname by itself, however that navigation ended.
  const [selectedPath, setSelectedPath] = useOptimistic(pathname)
  const selectedTab =
    selectedPath.replace(/\/groups\/[^\/]+\/([^/]+).*/, '$1') || 'expenses'
  const router = useRouter()

  const openTab = (tab: string) => {
    const path = `/groups/${groupId}/${tab}`
    // Already there, or on the way: one tap can get here more than once.
    if (path === selectedPath) return
    startTransition(() => {
      setSelectedPath(path)
      router.push(path)
    })
  }

  const tabs: {
    value: (typeof TAB_VALUES)[number]
    label: string
    Icon: ComponentType<any>
  }[] = [
    { value: 'expenses', label: t('Expenses.title'), Icon: Receipt },
    { value: 'balances', label: t('Balances.title'), Icon: Scale },
    { value: 'stats', label: t('Stats.title'), Icon: BarChart3 },
    { value: 'activity', label: t('Activity.title'), Icon: Activity },
    { value: 'edit', label: t('Settings.title'), Icon: Settings },
  ]

  // Re-run on navigation because prefetched entries expire; Next skips the ones
  // that are still fresh.
  useEffect(() => {
    for (const tab of TAB_VALUES) {
      const path = `/groups/${groupId}/${tab}`
      if (path !== pathname) router.prefetch(path)
    }
  }, [router, groupId, pathname])

  return (
    <Tabs
      value={selectedTab}
      className="[&>*]:border flex-1 min-w-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      onValueChange={openTab}
    >
      <TabsList className="flex h-11 w-full md:inline-flex md:h-10 md:w-auto">
        {tabs.map(({ value, label, Icon }) => (
          <TabsTrigger
            key={value}
            value={value}
            title={label}
            aria-label={label}
            // Radix ignores the selected tab, but from a page below it, such as
            // the expense form, tapping it should lead back to the tab itself.
            onClick={() => {
              if (value === selectedTab) openTab(value)
            }}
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
