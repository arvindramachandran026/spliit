import { readFileSync } from 'fs'
import { join } from 'path'
import {
  builtInCategories,
  BuiltInCategoryName,
  categoryKeywords,
  ignoredPhrases,
} from './category-keywords'
import {
  CategorizedTitle,
  getTitleWords,
  normalizeTitle,
  suggestCategory,
  suggestFromHistory,
  suggestFromKeywords,
} from './category-suggestion'

const idOf = (name: BuiltInCategoryName) =>
  builtInCategories.find((category) => category[2] === name)![0]
const nameOf = (id: number | null) =>
  builtInCategories.find((category) => category[0] === id)?.[2] ?? null

/** Past expenses, the most recent first. */
const history = (...expenses: [string, BuiltInCategoryName][]) =>
  expenses.map(([title, category]) => ({ title, categoryId: idOf(category) }))

describe('normalizeTitle', () => {
  it.each([
    ['  Électricité ', 'electricite'],
    ['MILK,  bread & eggs!', 'milk bread eggs'],
    ['Domino’s', 'dominos'],
    ["McDonald's", 'mcdonalds'],
    ['Wi-Fi', 'wi fi'],
    ['Netflix 12', 'netflix'],
    ['Netflix March 2026', 'netflix'],
    ['Netflix (Sept. 1st)', 'netflix'],
    ['Rent 12/03/2026', 'rent'],
    ['Room 101 dinner', 'room 101 dinner'],
    ['March', 'march'],
    ['2026', '2026'],
    ['किराया २०२६', 'किराया'],
    ['...', ''],
    ['🍕🍕', ''],
    ['', ''],
  ])('normalizes %j to %j', (title, normalized) => {
    expect(normalizeTitle(title)).toBe(normalized)
  })

  it('keeps the vowel signs of other scripts', () => {
    expect(normalizeTitle('दूध')).toBe('दूध'.normalize('NFC'))
    expect(normalizeTitle('दूध')).not.toBe(normalizeTitle('दध'))
    expect(normalizeTitle('ガス')).not.toBe(normalizeTitle('カス'))
  })
})

describe('built-in categories', () => {
  it('are the ones the migrations insert', () => {
    const inserted = [
      '20240108194443_add_categories',
      '20250308000000_add_category_donation',
    ].flatMap((migration) => {
      const sql = readFileSync(
        join(process.cwd(), 'prisma/migrations', migration, 'migration.sql'),
        'utf8',
      )
      return [...sql.matchAll(/VALUES \((\d+), '([^']+)', '([^']+)'\)/g)].map(
        ([, id, grouping, name]) => [Number(id), grouping, name],
      )
    })
    expect(builtInCategories).toEqual(inserted)
  })
})

describe('keywords', () => {
  const entries = Object.entries(categoryKeywords).flatMap(([name, keywords]) =>
    keywords.map((keyword) => [keyword, name] as const),
  )

  it('are normalized, and listed only once', () => {
    const all = [...entries.map(([keyword]) => keyword), ...ignoredPhrases]
    for (const keyword of all) {
      expect(getTitleWords(keyword).join(' ')).toBe(keyword)
    }
    expect(all.filter((keyword, i) => all.indexOf(keyword) !== i)).toEqual([])
  })

  it.each(entries)('%j picks %s', (keyword, name) => {
    expect(nameOf(suggestFromKeywords(keyword))).toBe(name)
  })

  it.each(ignoredPhrases)('%j picks nothing', (phrase) => {
    expect(suggestFromKeywords(phrase)).toBeNull()
  })
})

describe('suggestFromKeywords', () => {
  it.each<[string, BuiltInCategoryName]>([
    ['Uber to airport', 'Taxi'],
    ['AUTO to station', 'Taxi'],
    ['Autos', 'Taxi'],
    ['Taxi to the hotel', 'Taxi'],
    ['Cab from cinema', 'Taxi'],
    ['Payment to doctor', 'Medical Expenses'],
    ['Lunch at the museum', 'Dining Out'],
    ['Petrol 500', 'Gas/Fuel'],
    ['Masala chai', 'Food and Drink'],
    ['Monthly kirana', 'Groceries'],
    ['Sabzi, doodh', 'Groceries'],
    ['Swiggy', 'Dining Out'],
    ['Swiggy Instamart', 'Groceries'],
    ['Zomato food', 'Dining Out'],
    ['Uber Eats', 'Dining Out'],
    ['IRCTC tickets', 'Bus/Train'],
    ['Jio recharge', 'TV/Phone/Internet'],
    ['JioMart', 'Groceries'],
    ['Wi-Fi bill', 'TV/Phone/Internet'],
    ['Maid salary', 'Cleaning'],
    ['Car insurance', 'Insurance'],
    ['Car rental', 'Car'],
    ['House rent', 'Rent'],
    ['Hot dogs', 'Dining Out'],
    ['Dog', 'Pets'],
    ['Gas bill', 'Heat/Gas'],
    ['Gas station', 'Gas/Fuel'],
    ['Café', 'Dining Out'],
  ])('picks a category for %j', (title, name) => {
    expect(nameOf(suggestFromKeywords(title))).toBe(name)
  })

  it.each([
    // Parts of words
    'Card',
    'Carrot',
    'Carpet',
    'Scar cream',
    'Business',
    'Busy day',
    'Automatic',
    'Autograph',
    'Training',
    'Parent',
    'Current',
    'Cabin',
    'Cabbage',
    'Steak',
    'Teacher',
    'Team outing',
    'Ginger',
    'Drum',
    'Carpool',
    'Petra',
    'Taxidermy',
    'Uberlândia',
    'Colander',
    'Giftedness',
    'Hotelier',
    // Words with several meanings
    'Gas',
    'Water',
    'Home',
    'Bike',
    'Book',
    'Drinks',
    'Indigo',
    'Bill',
    'Mobile',
    'Room',
    // Several categories
    'Dinner and movie',
    'Hotel and flights',
    'Auto, petrol',
    // Phrases with a misleading word
    'Auto pay',
    'Auto-renewal',
    'Gift cards',
    'Cable car',
    // Nothing to go by
    'Stuff',
    'Villa',
    '',
    '   ',
    '42',
    '🚕',
  ])('picks nothing for %j', (title) => {
    expect(suggestFromKeywords(title)).toBeNull()
  })

  it('does not join words that a phrase separated', () => {
    // "board" and "game" are apart, and "movie ticket" is in between.
    expect(nameOf(suggestFromKeywords('board movie ticket game'))).toBe(
      'Movies',
    )
  })
})

describe('suggestFromHistory', () => {
  it.each([
    'Saravana',
    'saravána!',
    '  SARAVANA ',
    'Saravana 12',
    'Saravana, 3 March 2026',
  ])('recognizes %j', (title) => {
    const expenses = history(['Saravana 7', 'Dining Out'])
    expect(nameOf(suggestFromHistory(title, expenses))).toBe('Dining Out')
  })

  it('prefers the most frequent category', () => {
    const expenses = history(
      ['Amma', 'Gifts'],
      ['Amma', 'Medical Expenses'],
      ['amma 2', 'Medical Expenses'],
    )
    expect(nameOf(suggestFromHistory('Amma', expenses))).toBe(
      'Medical Expenses',
    )
  })

  it('then prefers the most recent one', () => {
    const expenses = history(
      ['Amma', 'Gifts'],
      ['Amma', 'Medical Expenses'],
      ['Amma', 'Medical Expenses'],
      ['Amma', 'Gifts'],
    )
    expect(nameOf(suggestFromHistory('Amma', expenses))).toBe('Gifts')
  })

  it('prefers the same title to similar ones', () => {
    const expenses = history(
      ['Office commute', 'Taxi'],
      ['Office commute', 'Taxi'],
      ['Office', 'Rent'],
    )
    expect(nameOf(suggestFromHistory('Office', expenses))).toBe('Rent')
  })

  it.each([
    ['Commute to the office', 'Office commute'],
    ['Office', 'Office commute'],
    ['Office commute', 'Office'],
    ['Saravana bill', 'Saravana'],
  ])('takes %j for something like %j', (title, past) => {
    const expenses = history([past, 'Bus/Train'])
    expect(nameOf(suggestFromHistory(title, expenses))).toBe('Bus/Train')
  })

  it.each([
    // Not all the words of either
    ['Office party', 'Office commute'],
    // Too little in common
    ['Office commute with everybody else', 'Office'],
    // The other word tells something else
    ['Office lunch', 'Office'],
    ['Office', 'Office lunch'],
    // Only filler words in common
    ['The bill', 'Phone bill'],
    ['Payment for the', 'Total'],
    // Parts of words
    ['Off', 'Office'],
    ['', 'Office'],
    ['🚕', '🍕'],
    ['12', '13'],
  ])('does not take %j for %j', (title, past) => {
    expect(suggestFromHistory(title, history([past, 'Bus/Train']))).toBeNull()
  })

  it('recognizes titles in other scripts', () => {
    const expenses = history(
      ['வாடகை', 'Rent'],
      ['दूध', 'Groceries'],
      ['タクシー', 'Taxi'],
      ['مطعم', 'Dining Out'],
    )
    expect(nameOf(suggestFromHistory('வாடகை 2', expenses))).toBe('Rent')
    expect(nameOf(suggestFromHistory('दूध', expenses))).toBe('Groceries')
    expect(nameOf(suggestFromHistory('タクシー', expenses))).toBe('Taxi')
    expect(nameOf(suggestFromHistory('مطعم', expenses))).toBe('Dining Out')
    expect(suggestFromHistory('火车', expenses)).toBeNull()
  })
})

describe('suggestCategory', () => {
  it('prefers the history to the keywords', () => {
    expect(nameOf(suggestCategory('Swiggy', []))).toBe('Dining Out')
    expect(
      nameOf(suggestCategory('Swiggy', history(['swiggy', 'Groceries']))),
    ).toBe('Groceries')
  })

  it('can pick a category that is not a built-in one', () => {
    expect(
      suggestCategory('Temple', [{ title: 'Temple', categoryId: 1234 }]),
    ).toBe(1234)
  })

  it.each(['\ud800', 'a'.repeat(200), 'क्‍ष', 'İstanbul', '\u0000', '(['])(
    'copes with %j',
    (title) => {
      expect(suggestCategory(title, history([title, 'Rent']))).not.toBe(0)
      expect(suggestCategory(title, [])).toBeNull()
    },
  )
})

describe('categories a group added', () => {
  const TEMPLE = 1000
  const custom = [
    { id: TEMPLE, name: 'Temple' },
    { id: 1001, name: 'Temple pass' },
    { id: 1002, name: 'Café {au} lait.' },
    { id: 1003, name: '🛕' },
    { id: 1004, name: 'मंदिर' },
  ]
  const suggest = (title: string, past: CategorizedTitle[] = []) =>
    suggestCategory(title, past, custom)

  it.each([
    ['Temple', TEMPLE],
    ['big TEMPLE visit', TEMPLE],
    ['Taxi to the temple', TEMPLE],
    ['Temple pass', 1001],
    ['cafe au lait', 1002],
    ['मंदिर दान', 1004],
    ['Templeton', null],
    ['Contemplate', null],
    ['🛕', null],
    ['Temple and cafe au lait', null],
    ['Taxi', 35],
  ])('picks for %j from their names: %j', (title, id) => {
    expect(suggest(title)).toBe(id)
  })

  it('come after what the group chose before', () => {
    const past = [
      { title: 'Temple donation', categoryId: idOf('Donation') },
      { title: 'Prasad', categoryId: TEMPLE },
    ]
    expect(suggest('Temple donation', past)).toBe(idOf('Donation'))
    expect(suggest('prasad 2', past)).toBe(TEMPLE)
  })

  it('tell apart a title from a similar one', () => {
    const past = history(['Lunch', 'Dining Out'])
    expect(suggest('Temple lunch', past)).toBe(TEMPLE)
    expect(suggest('Team lunch', past)).toBe(idOf('Dining Out'))
  })
})
