import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

/**
 * Placeholder for a tab's content, shown by each tab's `loading.tsx`. Those sit
 * in the tabs' own segments rather than next to the group layout, so that the
 * redirect in `/groups/[groupId]` and the expense forms stay out of them.
 */
export function TabLoading({ className = 'mb-4' }: { className?: string }) {
  return (
    <Card className={className} aria-busy="true" data-testid="tab-loading">
      <CardHeader className="p-4 sm:p-6">
        <Skeleton className="my-1 h-5 w-32" />
        <Skeleton className="h-3 w-56 max-w-full" />
      </CardHeader>
      <CardContent className="flex flex-col gap-5 px-4 sm:px-6">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex justify-between gap-3">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-4 w-16" />
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
