import { describe, expect, it } from 'vitest';
import { numbersInText, valueNumbersSpoken } from '../src/index.js';

const nums = (t: string): number[] => [...numbersInText(t)].sort((a, b) => a - b);

describe('numbersInText (D-04)', () => {
  it('reads number words and digits', () => {
    const s = numbersInText('it is five times bigger and has two spoons');
    expect(s.has(5)).toBe(true);
    expect(s.has(2)).toBe(true);
  });

  it('reads scales, compounds and specials', () => {
    expect(nums('a hundred')).toEqual([100]);
    expect(nums('twenty-one')).toEqual([21]);
    expect(nums('twenty one')).toEqual([21]);
    expect(nums('half')).toEqual([0.5]);
    expect(nums('twice')).toEqual([2]);
    expect(nums('double')).toEqual([2]);
    expect(nums('1,000')).toEqual([1000]);
    expect(nums('a thousand')).toEqual([1000]);
    expect(nums('3 million')).toEqual([3000000]);
    expect(nums('three million')).toEqual([3000000]);
    expect(nums('two hundred and five')).toEqual([205]);
    expect(nums('one thousand two hundred')).toEqual([1200]);
    expect(nums('2.5 liters')).toEqual([2.5]);
    expect(nums('5x')).toEqual([5]);
  });

  it('keeps separate numbers separate', () => {
    expect(nums('two or three')).toEqual([2, 3]);
    expect(nums('one 2')).toEqual([1, 2]);
  });

  it('ignores a and an without a scale', () => {
    expect(nums('a cat and an owl')).toEqual([]);
  });
});

describe('valueNumbersSpoken (D-04)', () => {
  it('"5x" matches "five times"', () => {
    expect(valueNumbersSpoken('5x', 'about five times saltier')).toBe(true);
  });

  it('"3x" does not match "five times"', () => {
    expect(valueNumbersSpoken('3x', 'about five times saltier')).toBe(false);
  });

  it('"2 spoons" matches "two spoons of salt"', () => {
    expect(valueNumbersSpoken('2 spoons', 'two spoons of salt')).toBe(true);
  });

  it('a value with no number is fine', () => {
    expect(valueNumbersSpoken('lots', 'there is a lot of it')).toBe(true);
  });
});
