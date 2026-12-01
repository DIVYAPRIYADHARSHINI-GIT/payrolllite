// Money helpers. Every amount in PayrollLite is a whole number of paise (1 rupee = 100 paise),
// held in a JavaScript number. No amount is ever stored or added up as a fractional rupee.

/** True for a whole, non-negative number of paise that JavaScript can hold exactly. */
export function isPaise(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Returns value x mul / div, rounded to the nearest multiple of `unit`, halves up.
 *
 * The fraction is rounded exactly once, straight to the final unit, so there is no double rounding
 * (for example to paise first and then to rupees). BigInt keeps the multiplication exact even when
 * the product would not fit in a JavaScript number.
 */
export function scale(value: number, mul: number, div: number, unit = 1): number {
  for (const n of [value, mul, div, unit]) {
    if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('scale() needs whole numbers that are zero or more');
  }
  if (div === 0 || unit === 0) throw new RangeError('scale() cannot divide by zero');
  const numerator = BigInt(value) * BigInt(mul);
  const denominator = BigInt(div) * BigInt(unit);
  // floor((2n + d) / 2d) is n / d rounded to the nearest whole number, halves up.
  const rounded = (2n * numerator + denominator) / (2n * denominator);
  const result = rounded * BigInt(unit);
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('The amount is too large');
  return Number(result);
}

/** Rounds down to a multiple of `unit`. Used for upper limits, which must never be exceeded. */
export function floorTo(value: number, unit: number): number {
  return value - (value % unit);
}

/** Groups digits the Indian way: 1234567 -> 12,34,567. */
export function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const lastThree = digits.slice(-3);
  const rest = digits.slice(0, -3);
  return `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${lastThree}`;
}

/** 123456789 paise -> "₹12,34,567.89". Pass another symbol (for example "Rs. ") where ₹ cannot be drawn. */
export function formatINR(paise: number, symbol = '\u20B9'): string {
  if (!Number.isSafeInteger(paise)) throw new RangeError('formatINR() needs a whole number of paise');
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const fraction = String(abs % 100).padStart(2, '0');
  return `${paise < 0 ? '-' : ''}${symbol}${groupIndian(String(rupees))}.${fraction}`;
}

/** 1234567 paise -> "12345.67": a plain number for CSV files, with no symbol and no digit grouping. */
export function plainRupees(paise: number): string {
  if (!Number.isSafeInteger(paise)) throw new RangeError('plainRupees() needs a whole number of paise');
  const abs = Math.abs(paise);
  return `${paise < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/** Basis points as a percentage: 4000 -> "40%", 1250 -> "12.5%", 833 -> "8.33%". */
export function formatPercent(basisPoints: number): string {
  const whole = Math.floor(basisPoints / 100);
  const fraction = basisPoints % 100;
  if (fraction === 0) return `${whole}%`;
  return `${whole}.${String(fraction).padStart(2, '0').replace(/0$/, '')}%`;
}

/**
 * Reads an amount typed in rupees ("1,234.50", "₹ 1234", "1234.5") and returns paise,
 * or null when the text is not a plain amount with at most two decimals. No floating point is used.
 */
export function parseRupees(text: string): number | null {
  const cleaned = text.replace(/[\u20B9,\s]/g, '');
  const match = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) return null;
  const paise = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(paise) ? paise : null;
}
