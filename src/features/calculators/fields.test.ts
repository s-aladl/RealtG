import { describe, expect, it } from 'vitest';
import { formatNumber } from '@/i18n/format';
import { parseAmount } from './fields';

describe('calculator amounts', () => {
  it('reads amounts as typed or as a picked suggestion shows them', () => {
    expect(parseAmount('548000')).toBe(548_000);
    expect(parseAmount(formatNumber(548_000, 'CA'))).toBe(548_000);
    expect(parseAmount(formatNumber(1_250_000, 'US'))).toBe(1_250_000);
    expect(parseAmount(' $4.79 ')).toBe(4.79);
  });

  it('leaves empty or unreadable text empty', () => {
    expect(parseAmount('')).toBeNull();
    expect(parseAmount(undefined)).toBeNull();
    expect(parseAmount('abc')).toBeNull();
    expect(parseAmount('-5')).toBeNull();
  });
});
