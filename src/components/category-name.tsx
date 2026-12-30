import {
  CategoryInfo,
  CUSTOM_GROUPING,
  getCategoryLabel,
} from '@/lib/categories'
import { useTranslations } from 'next-intl'

/**
 * The name of a category. One that a user typed has its own direction, whatever
 * that of the page is, which also makes it lose its end when truncated.
 */
export function CategoryName({
  category,
  className,
}: {
  category: Pick<CategoryInfo, 'grouping' | 'name'>
  className?: string
}) {
  const t = useTranslations('Categories')
  const Element = category.grouping === CUSTOM_GROUPING ? 'bdi' : 'span'
  return (
    <Element className={className}>{getCategoryLabel(category, t)}</Element>
  )
}
