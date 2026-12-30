import { MAX_AMOUNT, parseAmountSearch } from './amount-search'
import { getCurrencyFromGroup } from './utils'

const group = (currencyCode: string | null, currency = '') =>
  getCurrencyFromGroup({ currency, currencyCode })

const INR = group('INR')
const parse = (search: string, locale = 'en-US', currency = INR) =>
  parseAmountSearch(search, currency, locale)

describe('parseAmountSearch', () => {
  it.each([
    ['500', 500_00],
    ['  500 ', 500_00],
    ['007', 7_00],
    ['500.50', 500_50],
    ['500.', 500_00],
    ['500.5', 500_50],
    ['.5', 50],
    ['0,500', 50],
    ['1,200', 1_200_00],
    ['1,20,000', 1_20_000_00],
    ['1,00,00,000.25', 1_00_00_000_25],
    ['1,234,567.89', 1_234_567_89],
    ['1.234.567,89', 1_234_567_89],
    ['1 234,50', 1_234_50],
    ['1\u202f234\u202f567', 1_234_567_00],
    ["1'234.50", 1_234_50],
    ['1’234', 1_234_00],
    ['1234,567', 1_234_57],
  ])('reads %p', (search, amount) => {
    expect(parse(search)).toBe(amount)
  })

  it.each([
    ['en-US', '1,200', 1_200_00],
    ['en-US', '1.200', 1_20],
    ['de-DE', '1.200', 1_200_00],
    ['de-DE', '1,200', 1_20],
    ['fr-FR', '1,200', 1_20],
    ['fr-FR', '1.200', 1_200_00],
    ['pt-BR', '1.200,50', 1_200_50],
    ['he', '1,200', 1_200_00],
    ['ja-JP', '1,200', 1_200_00],
    // Not ambiguous, so the same everywhere.
    ['en-US', '500,50', 500_50],
    ['de-DE', '500.50', 500_50],
    ['de-DE', '1,200.50', 1_200_50],
    ['de-DE', '1,20,000', 1_20_000_00],
  ])('settles what is ambiguous by locale: %s %p', (locale, search, amount) => {
    expect(parse(search, locale)).toBe(amount)
  })

  it.each([
    ['₹500', 'INR', 500_00],
    ['₹ 500', 'INR', 500_00],
    ['500₹', 'INR', 500_00],
    ['INR 500', 'INR', 500_00],
    ['500 inr', 'INR', 500_00],
    ['Rs.500', 'INR', 500_00],
    ['Rs 1,20,000', 'INR', 1_20_000_00],
    ['$.50', 'USD', 50],
    ['US$5', 'CAD', null],
    ['CA$5', 'CAD', 5_00],
    ['$5', 'CAD', 5_00],
    ['S/.500', 'PEN', 500_00],
    ['S/500', 'PEN', 500_00],
    ['500 kr.', 'DKK', 500_00],
    ['€500', 'INR', null],
    ['₹500 INR', 'INR', null],
    ['₹', 'INR', null],
  ])(
    'reads the currency of the group only: %p in %s',
    (search, code, amount) => {
      expect(parse(search, 'en-US', group(code))).toBe(amount)
    },
  )

  it('reads amounts as they are displayed', () => {
    for (const locale of ['en-US', 'de-DE', 'fr-FR', 'he', 'ar', 'sv'])
      for (const code of ['INR', 'EUR', 'SEK', 'AED', 'ILS'])
        expect(
          parse(
            new Intl.NumberFormat(locale, {
              style: 'currency',
              currency: code,
            }).format(1234567.5),
            locale,
            group(code),
          ),
        ).toBe(1_234_567_50)
  })

  it('uses the decimal digits of the currency', () => {
    expect(parse('500', 'en-US', group('JPY'))).toBe(500)
    expect(parse('1,200', 'en-US', group('JPY'))).toBe(1_200)
    expect(parse('1.5', 'en-US', group('KWD'))).toBe(1_500)
    expect(parse('1.234', 'en-US', group('KWD'))).toBe(1_234)
    expect(parse('1.234', 'de-DE', group('KWD'))).toBe(1_234_000)
  })

  it('accepts any custom symbol, or none', () => {
    expect(parse('500 (pts)*', 'en-US', group(null, '(pts)*'))).toBe(500_00)
    expect(parse('C4 500', 'en-US', group(null, 'C4'))).toBe(500_00)
    expect(parse('500', 'en-US', group(null, '5'))).toBe(500_00)
    expect(parse('500', 'en-US', group(null, ''))).toBe(500_00)
  })

  it.each([
    '',
    ' ',
    '.',
    ',',
    'dinner',
    '2 tickets',
    'Room 500',
    '500 or 600',
    '-500',
    '1-2',
    '1e5',
    '0x10',
    'Infinity',
    'NaN',
    '1,2,3',
    '1.2.3',
    '30.12.2026',
    '30/12/2026',
    '1,200,00',
    '1,200.300,400',
    '12:30',
    '50%',
  ])('leaves %p to the text search', (search) => {
    expect(parse(search)).toBeNull()
  })

  it('leaves zero and what the database cannot hold to the text search', () => {
    for (const search of ['0', '0.00', '0.001', '9'.repeat(200)])
      expect(parse(search)).toBeNull()
    expect(parse('21474836.47')).toBe(MAX_AMOUNT)
    expect(parse('21474836.48')).toBeNull()
    expect(parse('2147483647', 'en-US', group('JPY'))).toBe(MAX_AMOUNT)
    expect(parse('2147483648', 'en-US', group('JPY'))).toBeNull()
  })
})
