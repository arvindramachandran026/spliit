import { getTitleWords } from '@/lib/categories'
import {
  builtInCategories,
  categoryKeywords,
  ignoredPhrases,
} from '@/lib/category-keywords'

export { getTitleWords }

export type CategorizedTitle = { title: string; categoryId: number }
export type CustomCategory = { id: number; name: string }

/** Words that can be left out of a title without changing what it is about. */
const FILLER_WORDS = new Set(
  (
    'a an and at by for from in my near of on or our the to with ' +
    'bill charge charges cost expense expenses fee fees misc paid payment total'
  ).split(' '),
)

/** What follows one of these is a place: "Taxi to the hotel" is a taxi. */
const PLACE_PREPOSITIONS = new Set(['at', 'from', 'near', 'to'])

const DATE_PART_PATTERN =
  /^(\p{N}+(st|nd|rd|th)?|jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)$/u

const isDatePart = (word: string) => DATE_PART_PATTERN.test(word)

/**
 * What two titles have in common when they are the same but for their case,
 * accents, punctuation, spacing, and the numbers and dates they end with. A
 * title made only of these is kept whole.
 */
export function normalizeTitle(title: string): string {
  const words = getTitleWords(title)
  let end = words.length
  while (end > 0 && isDatePart(words[end - 1])) end--
  return words.slice(0, end || words.length).join(' ')
}

/** Category id by phrase, or null for a phrase to ignore. */
const phrases = new Map<string, number | null>()
const groupings = new Map<number, string>()
/** The categories named like their grouping, which stand for all of it. */
const generalCategories = new Set<number>()
for (const [id, grouping, name] of builtInCategories) {
  groupings.set(id, grouping)
  if ((grouping as string) === name) generalCategories.add(id)
  if (name === 'General' || name === 'Payment') continue
  for (const keyword of categoryKeywords[name]) phrases.set(keyword, id)
}
for (const phrase of ignoredPhrases) phrases.set(phrase, null)
const longestPhrase = Math.max(
  ...Array.from(phrases.keys(), (phrase) => phrase.split(' ').length),
)

function findPhrase(phrase: string) {
  const id = phrases.get(phrase)
  return id === undefined ? phrases.get(phrase.replace(/s$/, '')) : id
}

/** The categories the words point to, each word being used only once. */
function findKeywordCategories(words: string[]): number[] {
  const found = new Set<number>()
  // The longest phrases first. What is left around one is searched separately,
  // so that words it stood between do not make up a phrase.
  let runs = [words]
  for (let length = longestPhrase; length > 0; length--) {
    runs = runs.flatMap((run) => {
      const left: string[][] = []
      let start = 0
      let i = 0
      while (i + length <= run.length) {
        const id = findPhrase(run.slice(i, i + length).join(' '))
        if (id === undefined) {
          i++
          continue
        }
        if (id !== null) found.add(id)
        left.push(run.slice(start, i))
        i += length
        start = i
      }
      return [...left, run.slice(start)]
    })
  }

  // "Zomato food" is about dining out, not about food in general.
  const ids = [...found]
  return ids.filter(
    (id) =>
      !generalCategories.has(id) ||
      !ids.some(
        (other) => other !== id && groupings.get(other) === groupings.get(id),
      ),
  )
}

/** The category the keywords point to, or null if there is none or several. */
export function suggestFromKeywords(title: string): number | null {
  const words = getTitleWords(title)
  const place = words.findIndex((word) => PLACE_PREPOSITIONS.has(word))
  let ids = place > 0 ? findKeywordCategories(words.slice(0, place)) : []
  if (ids.length === 0) ids = findKeywordCategories(words)
  return ids.length === 1 ? ids[0] : null
}

/**
 * The ids of the categories a group added whose names are in the words, whole.
 * A name within a longer one that is there too does not count: "Temple pass"
 * is not about "Temple".
 */
function findCustomCategories(
  words: string[],
  customCategories: CustomCategory[],
): number[] {
  const has = (text: string, phrase: string) =>
    ` ${text} `.includes(` ${phrase} `)
  const text = words.join(' ')
  const found = customCategories
    .map(({ id, name }) => ({ id, phrase: getTitleWords(name).join(' ') }))
    .filter(({ phrase }) => phrase && has(text, phrase))
  return found
    .filter(
      ({ phrase }) =>
        !found.some(
          (other) => other.phrase !== phrase && has(other.phrase, phrase),
        ),
    )
    .map(({ id }) => id)
}

/** The most frequent category, the one used last among equals. */
function pickCategory(expenses: CategorizedTitle[]): number | null {
  const counts = new Map<number, number>()
  for (const { categoryId } of expenses) {
    counts.set(categoryId, (counts.get(categoryId) ?? 0) + 1)
  }
  let picked: number | null = null
  let highestCount = 0
  // Maps keep the insertion order, so the category used last comes first.
  for (const [categoryId, count] of counts) {
    if (count > highestCount) {
      picked = categoryId
      highestCount = count
    }
  }
  return picked
}

const getSignificantWords = (title: string) =>
  new Set(
    getTitleWords(title).filter(
      (word) => !FILLER_WORDS.has(word) && !isDatePart(word),
    ),
  )

/**
 * Whether two titles are likely about the same thing: all the words of one are
 * in the other and are at least half of it, and none of the additional words
 * is a keyword or a category the group added. "Office" is like "Office commute"
 * but not "Office lunch".
 */
function areSimilar(
  a: Set<string>,
  b: Set<string>,
  customCategories: CustomCategory[],
): boolean {
  const [short, long] = a.size <= b.size ? [a, b] : [b, a]
  if (short.size === 0 || short.size * 2 < long.size) return false
  for (const word of short) if (!long.has(word)) return false
  const additional = [...long].filter((word) => !short.has(word))
  return (
    findKeywordCategories(additional).length === 0 &&
    findCustomCategories(additional, customCategories).length === 0
  )
}

/**
 * The category the past expenses of a group point to. They must be given the
 * most recent first, without those whose category was not chosen.
 */
export function suggestFromHistory(
  title: string,
  expenses: CategorizedTitle[],
  customCategories: CustomCategory[] = [],
): number | null {
  const normalizedTitle = normalizeTitle(title)
  if (!normalizedTitle) return null
  const same = expenses.filter(
    (expense) => normalizeTitle(expense.title) === normalizedTitle,
  )
  if (same.length > 0) return pickCategory(same)

  const words = getSignificantWords(title)
  return pickCategory(
    expenses.filter((expense) =>
      areSimilar(words, getSignificantWords(expense.title), customCategories),
    ),
  )
}

/** Picks a category for a title, or null when nothing is certain enough. */
export function suggestCategory(
  title: string,
  expenses: CategorizedTitle[],
  customCategories: CustomCategory[] = [],
): number | null {
  const fromHistory = suggestFromHistory(title, expenses, customCategories)
  if (fromHistory !== null) return fromHistory

  const ids = findCustomCategories(getTitleWords(title), customCategories)
  if (ids.length > 0) return ids.length === 1 ? ids[0] : null
  return suggestFromKeywords(title)
}
