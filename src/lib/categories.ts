import type { Category } from '@/generated/prisma/browser'
import { z } from 'zod'

/** What the app shows of a category. */
export type CategoryInfo = Pick<Category, 'id' | 'grouping' | 'name'>

/** The grouping of all the categories that groups added for themselves. */
export const CUSTOM_GROUPING = 'Custom'

export const MAX_CUSTOM_CATEGORIES = 50
export const CATEGORY_NAME_MAX = 50

/**
 * A text without case and accents, to compare it. Only the marks used with
 * Latin, Greek and Cyrillic letters count as accents: in other scripts, such as
 * Devanagari, marks are vowels.
 */
export function foldCaseAndAccents(text: string): string {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
}

/** The words of a title, without case, accents and punctuation. */
export function getTitleWords(title: string): string[] {
  return foldCaseAndAccents(title)
    .replace(/['\u2018\u2019\u200b-\u200d\ufeff]/g, '')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
}

/** What two category names have in common when they are taken as the same. */
export function getCategoryNameKey(name: string): string {
  return foldCaseAndAccents(name).replace(/\s+/g, ' ').trim()
}

export const categoryNameSchema = z
  .string()
  // Far more than any valid name, so that nothing below runs on a huge text.
  .max(1_000)
  .transform((name) => name.replace(/\s+/g, ' ').trim())
  .pipe(
    z
      .string()
      .min(1)
      // Code points, so that an emoji does not count twice.
      .refine((name) => [...name].length <= CATEGORY_NAME_MAX)
      // No control characters, nor those that change the text direction, which
      // could affect what surrounds the name.
      .refine((name) => !/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(name))
      // Something to see
      .refine((name) => /[\p{L}\p{N}\p{P}\p{S}]/u.test(name)),
  )

type Translate = (key: string) => string

/**
 * The name of a category as shown to the user, `t` being the translations of
 * `Categories`. The name of one that a group added is shown as it was typed.
 */
export function getCategoryLabel(
  { grouping, name }: Pick<Category, 'grouping' | 'name'>,
  t: Translate,
): string {
  return grouping === CUSTOM_GROUPING ? name : t(`${grouping}.${name}`)
}

/** The heading of a grouping of categories, as shown to the user. */
export function getGroupingLabel(grouping: string, t: Translate): string {
  return t(
    grouping === CUSTOM_GROUPING ? 'customHeading' : `${grouping}.heading`,
  )
}

/**
 * Like {@link getCategoryLabel}, to be put within another text where there can
 * be no `<bdi>`, such as an attribute: the direction of a name typed by a user
 * must not affect the rest of the text.
 */
export function getIsolatedCategoryLabel(
  category: Pick<Category, 'grouping' | 'name'>,
  t: Translate,
): string {
  const label = getCategoryLabel(category, t)
  return category.grouping === CUSTOM_GROUPING ? `\u2068${label}\u2069` : label
}
