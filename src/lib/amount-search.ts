import { Currency } from './currency'
import { amountAsMinorUnits } from './utils'

/** The largest amount the database holds, in minor units. */
export const MAX_AMOUNT = 2 ** 31 - 1

// Thousands, then Indian grouping: the same separator all along, and no leading
// zero. Spaces cover the no-break and narrow ones Intl puts in amounts.
const GROUPED_THOUSANDS = /^[1-9]\d{0,2}([\s'’.,])\d{3}(?:\1\d{3})*$/
const GROUPED_LAKHS = /^[1-9]\d?([\s'’.,])\d{2}(?:\1\d{2})*\1\d{3}$/

/** Invisible marks that set the direction of an amount, e.g. in Hebrew. */
const DIRECTION_MARKS = /[\u061c\u200e\u200f]/g

/**
 * Reads a search as an amount in minor units of the group currency, or returns
 * null when it is only text.
 *
 * An amount is a number, alone or with the symbol or code of the currency on
 * either side. As in the expense form, both a dot and a comma can be the decimal
 * separator whatever the locale. Unlike there, digits can also be grouped, so:
 *  - when there are both, the last one is the decimal separator;
 *  - one that is repeated, as in "1,20,000", groups digits;
 *  - one that is followed by exactly three digits, as in "1,200", could be
 *    either: it is the decimal separator if it is that of the locale;
 *  - any other is the decimal separator, as in "500,50" or "0,500".
 *
 * Zero and what the database cannot hold are not amounts an expense can have,
 * so they are only searched for as text.
 */
export function parseAmountSearch(
  search: string,
  currency: Currency,
  locale: string,
): number | null {
  const text = search.replace(DIRECTION_MARKS, '').trim()
  // As is first, in case the custom symbol of a group has digits.
  const number =
    parseNumber(text, locale) ??
    parseNumber(removeCurrency(text, currency, locale), locale)
  if (number === null) return null

  const amount = amountAsMinorUnits(number, currency)
  return amount > 0 && amount <= MAX_AMOUNT ? amount : null
}

function parseNumber(text: string, locale: string): number | null {
  const whole = parseWhole(text)
  const [, integer, separator, fraction] = /^(.*)([.,])(\d*)$/.exec(text) ?? []
  const integerPart = integer ? parseWhole(integer) : '0'
  const decimal =
    separator &&
    (integer || fraction) &&
    integerPart !== null &&
    !integer.includes(separator)
      ? `${integerPart}.${fraction}`
      : null

  const number =
    whole !== null && decimal !== null
      ? separator === getDecimalSeparator(locale)
        ? decimal
        : whole
      : (whole ?? decimal)
  return number === null ? null : Number(number)
}

function parseWhole(text: string): string | null {
  return /^\d+$/.test(text) ||
    GROUPED_THOUSANDS.test(text) ||
    GROUPED_LAKHS.test(text)
    ? text.replace(/\D/g, '')
    : null
}

function getDecimalSeparator(locale: string): string | undefined {
  return new Intl.NumberFormat(locale)
    .formatToParts(1.5)
    .find(({ type }) => type === 'decimal')?.value
}

/** Removes the currency from either side of the text, in any case. */
function removeCurrency(
  text: string,
  currency: Currency,
  locale: string,
): string {
  const symbols = [currency.symbol, currency.symbol_native, currency.code]
  if (currency.code) {
    // The symbols amounts are displayed with, which can differ from the above.
    for (const currencyDisplay of ['symbol', 'narrowSymbol'] as const) {
      const symbol = new Intl.NumberFormat(locale, {
        style: 'currency',
        currency: currency.code,
        currencyDisplay,
      })
        .formatToParts(0)
        .find(({ type }) => type === 'currency')?.value
      if (symbol) symbols.push(symbol)
    }
  }

  const patterns = symbols
    .map((symbol) => symbol.replace(DIRECTION_MARKS, '').trim())
    .filter(Boolean)
    // The longest first, as one can start with another.
    .sort((a, b) => b.length - a.length)
    .map((symbol) => {
      const pattern = symbol
        .replace(/\.$/, '')
        .replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
      // Abbreviations come with or without a dot, which is not a decimal
      // separator: "Rs.500", "500 kr".
      return /[\p{L}.]$/u.test(symbol) ? `${pattern}\\.?` : pattern
    })
  if (patterns.length === 0) return text

  const currencyPattern = `(?:${patterns.join('|')})`
  const start = new RegExp(`^${currencyPattern}\\s*`, 'iu')
  const end = new RegExp(`\\s*${currencyPattern}$`, 'iu')
  return start.test(text) ? text.replace(start, '') : text.replace(end, '')
}
