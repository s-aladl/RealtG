import { describe, expect, it } from 'vitest';
import {
  CMHC_PREMIUMS, balanceAfter, canadaInsurance, canadaMinimumDownPayment, canadaMinimumDownPaymentParts, monthlyPayment, monthlyRate,
  pmiRequired, privateMortgageInsurance, summarizeMortgage,
} from './mortgage';

describe('mortgage payments', () => {
  it('compounds U.S. rates monthly and Canadian fixed rates semi-annually', () => {
    expect(monthlyRate(6, 'monthly')).toBeCloseTo(0.005, 12);
    expect(monthlyRate(5, 'semi-annual')).toBeCloseTo(0.0041239155, 9); // (1 + 0.05/2)^(1/6) − 1
    expect(monthlyPayment(400_000, 6, 30, 'monthly')).toBeCloseTo(2398.2, 2);
    expect(monthlyPayment(500_000, 5, 25, 'semi-annual')).toBeCloseTo(2908.02, 2);
  });

  it('handles a zero rate and an empty loan', () => {
    expect(monthlyPayment(360_000, 0, 30, 'monthly')).toBe(1000);
    expect(monthlyPayment(0, 5, 25, 'monthly')).toBe(0);
    expect(balanceAfter(360_000, 0, 30, 'monthly', 120)).toBe(240_000);
  });

  it('gives the balance after a number of payments, and the totals', () => {
    expect(balanceAfter(400_000, 6, 30, 'monthly', 60)).toBeCloseTo(372_217.43, 1);
    expect(balanceAfter(400_000, 6, 30, 'monthly', 360)).toBeCloseTo(0, 4);
    const summary = summarizeMortgage({ price: 500_000, downPayment: 100_000, annualPercent: 6, years: 30, compounding: 'monthly' });
    expect(summary).toMatchObject({ baseLoan: 400_000, loan: 400_000, months: 360 });
    expect(summary.totalInterest).toBeCloseTo(463_352.76, 1);
    const insured = summarizeMortgage({ price: 500_000, downPayment: 25_000, annualPercent: 5, years: 25, compounding: 'semi-annual', premium: 19_000 });
    expect(insured.loan).toBe(494_000);
  });
});

describe('Canadian down payments and mortgage insurance', () => {
  it('requires 5% of the first $500,000 and 10% of the rest, or 20% from $1.5 million', () => {
    expect(canadaMinimumDownPayment(400_000)).toBe(20_000);
    expect(canadaMinimumDownPayment(700_000)).toBe(45_000);
    expect(canadaMinimumDownPayment(1_499_999)).toBeCloseTo(124_999.9, 6);
    expect(canadaMinimumDownPayment(1_500_000)).toBe(300_000);
  });

  it('lists the parts of the minimum down payment', () => {
    expect(canadaMinimumDownPaymentParts(400_000)).toEqual([{ percent: 5, of: 400_000 }]);
    expect(canadaMinimumDownPaymentParts(650_000)).toEqual([{ percent: 5, of: 500_000 }, { percent: 10, of: 150_000 }]);
    expect(canadaMinimumDownPaymentParts(1_600_000)).toEqual([{ percent: 20, of: 1_600_000 }]);
    expect(canadaMinimumDownPaymentParts(0)).toEqual([]);
  });

  it('charges CMHC’s premium by loan-to-value, with the surcharge over 25 years', () => {
    expect(canadaInsurance({ price: 500_000, downPayment: 25_000, years: 25, extendedAmortization: false }))
      .toMatchObject({ required: true, ltv: 95, band: CMHC_PREMIUMS[2], surcharge: 0, premiumPercent: 4, premium: 19_000, problems: [] });
    const tenPercent = canadaInsurance({ price: 500_000, downPayment: 50_000, years: 25, extendedAmortization: false });
    expect(tenPercent).toMatchObject({ band: { above: 85, upTo: 90, premium: 3.1 }, surcharge: 0, premiumPercent: 3.1, maxYears: 25 });
    expect(tenPercent.premium).toBeCloseTo(13_950, 6);
    const thirtyYears = canadaInsurance({ price: 500_000, downPayment: 50_000, years: 30, extendedAmortization: true });
    expect(thirtyYears).toMatchObject({ band: { premium: 3.1 }, surcharge: 0.2, maxYears: 30 });
    expect(thirtyYears.premiumPercent).toBeCloseTo(3.3, 9);
    expect(thirtyYears.premium).toBeCloseTo(14_850, 6);
    expect(canadaInsurance({ price: 500_000, downPayment: 72_500, years: 25, extendedAmortization: false }).premiumPercent).toBe(3.1); // 85.5%
    expect(canadaInsurance({ price: 500_000, downPayment: 75_000, years: 25, extendedAmortization: false }).premiumPercent).toBe(2.8); // 85%
  });

  it('only allows 30 years for first-time buyers and new builds, and changes nothing else', () => {
    const insured = { price: 500_000, downPayment: 50_000, years: 25 };
    expect(canadaInsurance({ ...insured, extendedAmortization: true })).toMatchObject({ premiumPercent: 3.1, surcharge: 0 });
    expect(canadaInsurance({ ...insured, extendedAmortization: false })).toMatchObject({ premiumPercent: 3.1, surcharge: 0 });
    const uninsured = { price: 500_000, downPayment: 100_000, years: 30 };
    expect(canadaInsurance({ ...uninsured, extendedAmortization: true })).toMatchObject({ required: false, premium: 0, problems: [] });
  });

  it('needs no insurance with 20% or more down', () => {
    expect(canadaInsurance({ price: 500_000, downPayment: 100_000, years: 30, extendedAmortization: false }))
      .toEqual({ required: false, ltv: 80, maxYears: 25, band: null, surcharge: 0, premiumPercent: null, premium: 0, problems: [] });
  });

  it('explains mortgages that cannot be insured', () => {
    const tooSmall = canadaInsurance({ price: 700_000, downPayment: 35_000, years: 25, extendedAmortization: false });
    expect(tooSmall).toMatchObject({ premiumPercent: null, premium: 0 });
    expect(tooSmall.problems[0]).toMatch(/below the minimum/);
    expect(canadaInsurance({ price: 1_500_000, downPayment: 200_000, years: 25, extendedAmortization: false }).problems[0]).toMatch(/\$1\.5 million/);
    expect(canadaInsurance({ price: 500_000, downPayment: 50_000, years: 30, extendedAmortization: false }).problems[0]).toMatch(/first-time buyers and new builds/);
  });
});

describe('U.S. private mortgage insurance', () => {
  it('is required above 80% loan-to-value', () => {
    expect(pmiRequired(480_000, 48_000)).toBe(true);
    expect(pmiRequired(480_000, 96_000)).toBe(false); // exactly 20% down
    expect(pmiRequired(0, 0)).toBe(false);
  });

  it('costs the yearly rate × the loan ÷ 12 until the scheduled balance reaches 78% of the price', () => {
    // $480,000 with 10% down at 6.25% over 30 years: the balance is first at most $374,400 (78%) after payment 106, $384,000 (80%) after 92.
    expect(privateMortgageInsurance({ price: 480_000, loan: 432_000, annualPercent: 6.25, years: 30, pmiPercent: 0.5 }))
      .toEqual({ monthly: 180, cancelRequestAfter: 92, months: 106, endsAtMidpoint: false, total: 19_080 });
    // At 0%: 95,000 − 263.89 × 65 = 77,847 ≤ 78,000; 95,000 − 263.89 × 57 = 79,958 ≤ 80,000.
    expect(privateMortgageInsurance({ price: 100_000, loan: 95_000, annualPercent: 0, years: 30, pmiPercent: 1.5 }))
      .toMatchObject({ months: 65, cancelRequestAfter: 57, monthly: 118.75 });
  });

  it('ends at the middle of the amortization when the balance falls slowly', () => {
    // At 15% the balance is still about 88% of the price after 180 payments.
    expect(privateMortgageInsurance({ price: 100_000, loan: 97_000, annualPercent: 15, years: 30, pmiPercent: 1 }))
      .toMatchObject({ months: 180, cancelRequestAfter: 180, endsAtMidpoint: true });
  });
});
