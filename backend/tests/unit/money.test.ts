import { describe, expect, it } from 'vitest';
import { floorTo, formatINR, formatPercent, groupIndian, isPaise, parseRupees, scale } from '../../src/lib/money.ts';
import { amountInWords, numberInWords } from '../../src/lib/words.ts';

describe('scale: exact multiply, divide and round', () => {
  it('rounds to the nearest whole number', () => {
    expect(scale(100, 1, 3)).toBe(33); // 33.33
    expect(scale(200, 1, 3)).toBe(67); // 66.67
    expect(scale(10, 1, 4)).toBe(3); // 2.5 -> up
  });

  it('rounds exact halves up (not to the nearest even number)', () => {
    expect(scale(1, 1, 2)).toBe(1); // 0.5
    expect(scale(3, 1, 2)).toBe(2); // 1.5
    expect(scale(5, 1, 2)).toBe(3); // 2.5
    expect(scale(7, 1, 2)).toBe(4); // 3.5
  });

  it('rounds to a unit, for example whole rupees', () => {
    expect(scale(4_666_649, 1, 1, 100)).toBe(4_666_600); // 46,666.49
    expect(scale(4_666_650, 1, 1, 100)).toBe(4_666_700); // 46,666.50 -> up
    expect(scale(5_000_000, 28, 30, 100)).toBe(4_666_700); // 46,666.67
    expect(scale(49, 1, 1, 100)).toBe(0);
    expect(scale(50, 1, 1, 100)).toBe(100);
  });

  it('rounds once: straight to the unit, not to paise first', () => {
    // 30,018.10 x 29/30 = 29,017.49666...
    expect(scale(3_001_810, 29, 30, 100)).toBe(2_901_700);
    // What double rounding would give: 29,017.50 and then 29,018.
    expect(scale(scale(3_001_810, 29, 30, 1), 1, 1, 100)).toBe(2_901_800);
  });

  it('is exact where floating point is not', () => {
    // 1.005 x 100 is 100.49999999999999 in floating point; here 1,005 thousandths round to 101 hundredths.
    expect(scale(1005, 1, 10)).toBe(101);
    // The product is larger than a JavaScript number can hold exactly.
    expect(scale(9_007_199_254_740_991, 3, 3)).toBe(9_007_199_254_740_991);
    expect(scale(900_000_000_000_000, 7777, 10_000)).toBe(699_930_000_000_000);
  });

  it('returns zero for zero and keeps whole results unchanged', () => {
    expect(scale(0, 5, 7)).toBe(0);
    expect(scale(5_000_000, 4000, 10_000)).toBe(2_000_000);
  });

  it('refuses fractions, negative numbers and division by zero', () => {
    expect(() => scale(1.5, 1, 1)).toThrow(RangeError);
    expect(() => scale(-1, 1, 1)).toThrow(RangeError);
    expect(() => scale(1, 1, 0)).toThrow(RangeError);
    expect(() => scale(1, 1, 1, 0)).toThrow(RangeError);
    expect(() => scale(Number.NaN, 1, 1)).toThrow(RangeError);
    expect(() => scale(9_007_199_254_740_991, 2, 1)).toThrow('too large');
  });
});

describe('money helpers', () => {
  it('recognises whole paise amounts', () => {
    expect(isPaise(0)).toBe(true);
    expect(isPaise(123_456)).toBe(true);
    expect(isPaise(-1)).toBe(false);
    expect(isPaise(1.5)).toBe(false);
    expect(isPaise('100')).toBe(false);
    expect(isPaise(Number.NaN)).toBe(false);
    expect(isPaise(2 ** 53)).toBe(false);
  });

  it('rounds limits down to a unit', () => {
    expect(floorTo(180_050, 100)).toBe(180_000);
    expect(floorTo(180_000, 100)).toBe(180_000);
    expect(floorTo(180_050, 1)).toBe(180_050);
  });

  it('groups digits the Indian way', () => {
    expect(groupIndian('0')).toBe('0');
    expect(groupIndian('999')).toBe('999');
    expect(groupIndian('1000')).toBe('1,000');
    expect(groupIndian('100000')).toBe('1,00,000');
    expect(groupIndian('1234567')).toBe('12,34,567');
    expect(groupIndian('123456789')).toBe('12,34,56,789');
  });

  it('formats rupees', () => {
    expect(formatINR(0)).toBe('\u20B90.00');
    expect(formatINR(5)).toBe('\u20B90.05');
    expect(formatINR(100_000)).toBe('\u20B91,000.00');
    expect(formatINR(123_456_789)).toBe('\u20B912,34,567.89');
    expect(formatINR(-250_050)).toBe('-\u20B92,500.50');
    expect(formatINR(8_010_000, 'Rs. ')).toBe('Rs. 80,100.00');
    expect(() => formatINR(1.5)).toThrow(RangeError);
  });

  it('formats percentages given in basis points', () => {
    expect(formatPercent(4000)).toBe('40%');
    expect(formatPercent(1200)).toBe('12%');
    expect(formatPercent(1250)).toBe('12.5%');
    expect(formatPercent(833)).toBe('8.33%');
    expect(formatPercent(1205)).toBe('12.05%');
    expect(formatPercent(10)).toBe('0.1%');
    expect(formatPercent(1)).toBe('0.01%');
    expect(formatPercent(50_000)).toBe('500%');
  });

  it('reads amounts typed in rupees', () => {
    expect(parseRupees('1234')).toBe(123_400);
    expect(parseRupees('1,234.50')).toBe(123_450);
    expect(parseRupees('\u20B9 1,00,000')).toBe(10_000_000);
    expect(parseRupees('0.5')).toBe(50);
    expect(parseRupees('0.05')).toBe(5);
    expect(parseRupees('19.99')).toBe(1_999); // 19.99 x 100 is 1998.9999999999998 in floating point
    expect(parseRupees('')).toBeNull();
    expect(parseRupees('12.345')).toBeNull();
    expect(parseRupees('-5')).toBeNull();
    expect(parseRupees('abc')).toBeNull();
    expect(parseRupees('1e5')).toBeNull();
  });
});

describe('amount in words', () => {
  it('spells whole numbers in the Indian system', () => {
    expect(numberInWords(0)).toBe('Zero');
    expect(numberInWords(7)).toBe('Seven');
    expect(numberInWords(19)).toBe('Nineteen');
    expect(numberInWords(20)).toBe('Twenty');
    expect(numberInWords(21)).toBe('Twenty One');
    expect(numberInWords(100)).toBe('One Hundred');
    expect(numberInWords(110)).toBe('One Hundred Ten');
    expect(numberInWords(999)).toBe('Nine Hundred Ninety Nine');
    expect(numberInWords(1_000)).toBe('One Thousand');
    expect(numberInWords(1_001)).toBe('One Thousand One');
    expect(numberInWords(74_327)).toBe('Seventy Four Thousand Three Hundred Twenty Seven');
    expect(numberInWords(100_000)).toBe('One Lakh');
    expect(numberInWords(105_000)).toBe('One Lakh Five Thousand');
    expect(numberInWords(1_234_567)).toBe('Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven');
    expect(numberInWords(10_000_000)).toBe('One Crore');
    expect(numberInWords(10_000_001)).toBe('One Crore One');
    expect(numberInWords(123_456_789)).toBe('Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine');
    expect(numberInWords(10_000_000_000)).toBe('One Thousand Crore');
  });

  it('writes a payslip amount with "Rupees ... Only"', () => {
    expect(amountInWords(0)).toBe('Rupees Zero Only');
    expect(amountInWords(100)).toBe('Rupees One Only');
    expect(amountInWords(7_432_700)).toBe('Rupees Seventy Four Thousand Three Hundred Twenty Seven Only');
    expect(amountInWords(8_010_000)).toBe('Rupees Eighty Thousand One Hundred Only');
  });

  it('adds the paise when there are any', () => {
    expect(amountInWords(12_345_678)).toBe('Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six and Seventy Eight Paise Only');
    expect(amountInWords(5)).toBe('Rupees Zero and Five Paise Only');
    expect(amountInWords(4_950_050)).toBe('Rupees Forty Nine Thousand Five Hundred and Fifty Paise Only');
  });

  it('refuses values that are not whole paise', () => {
    expect(() => amountInWords(10.5)).toThrow(RangeError);
    expect(() => numberInWords(-1)).toThrow(RangeError);
  });
});
