/**
 * Mortgage arithmetic for the Market tab's calculator: payments, interest and, in Canada, the minimum
 * down payment and mortgage default insurance (CMHC's premium schedule); in the U.S., private mortgage
 * insurance at the person's own rate and when the Homeowners Protection Act ends it. Pure functions;
 * amounts are in the location's own currency and are never converted.
 *
 * Canadian fixed-rate mortgages state their rate compounded semi-annually (Interest Act); most variable
 * rates and U.S. mortgages compound monthly.
 */

export type Compounding = 'monthly' | 'semi-annual';

/** The monthly interest rate (a fraction) for a yearly rate in percent. */
export function monthlyRate(annualPercent: number, compounding: Compounding): number {
  const yearly = annualPercent / 100;
  return compounding === 'monthly' ? yearly / 12 : (1 + yearly / 2) ** (1 / 6) - 1;
}

/** The monthly payment of principal and interest that repays `principal` over `years`. */
export function monthlyPayment(principal: number, annualPercent: number, years: number, compounding: Compounding): number {
  const months = Math.round(years * 12);
  if (principal <= 0 || months <= 0) return 0;
  const rate = monthlyRate(annualPercent, compounding);
  return rate === 0 ? principal / months : (principal * rate) / (1 - (1 + rate) ** -months);
}

/** The balance still owed after `months` payments. */
export function balanceAfter(principal: number, annualPercent: number, years: number, compounding: Compounding, months: number): number {
  const rate = monthlyRate(annualPercent, compounding);
  const payment = monthlyPayment(principal, annualPercent, years, compounding);
  const paid = Math.min(months, Math.round(years * 12));
  const balance = rate === 0 ? principal - payment * paid : principal * (1 + rate) ** paid - payment * (((1 + rate) ** paid - 1) / rate);
  return Math.max(0, balance);
}

/** Purchase prices at or above this cannot be insured, so they need 20% down (Canada). */
export const CANADA_INSURED_PRICE_LIMIT = 1_500_000;
/** Insured mortgages are amortized over at most 25 years, or 30 for first-time buyers and new builds. */
export const CANADA_INSURED_MAX_YEARS = 25;
export const CANADA_INSURED_EXTENDED_YEARS = 30;

/** One part of the minimum down payment: `percent`% of `of` dollars of the price. */
export interface DownPaymentPart {
  percent: number;
  of: number;
}

/** The parts of Canada's minimum down payment: 5% of the first $500,000 and 10% of the rest, or 20% of all of it at $1.5 million or more. */
export function canadaMinimumDownPaymentParts(price: number): DownPaymentPart[] {
  if (price <= 0) return [];
  if (price >= CANADA_INSURED_PRICE_LIMIT) return [{ percent: 20, of: price }];
  return [{ percent: 5, of: Math.min(price, 500_000) }, ...(price > 500_000 ? [{ percent: 10, of: price - 500_000 }] : [])];
}

/** The smallest down payment allowed in Canada: 5% of the first $500,000, 10% of the rest; 20% at $1.5 million or more. */
export function canadaMinimumDownPayment(price: number): number {
  return canadaMinimumDownPaymentParts(price).reduce((sum, part) => sum + (part.of * part.percent) / 100, 0);
}

/** A band of CMHC's premium schedule: a loan of more than `above`% and at most `upTo`% of the price pays `premium`% of the loan. */
export interface CmhcPremiumBand {
  above: number;
  upTo: number;
  premium: number;
}

/**
 * CMHC's homeowner premiums for the loan-to-values that need insurance (over 80%, i.e. less than 20% down;
 * the schedule's lower bands only apply to optional insurance and never arise here).
 */
export const CMHC_PREMIUMS: readonly CmhcPremiumBand[] = [
  { above: 80, upTo: 85, premium: 2.8 },
  { above: 85, upTo: 90, premium: 3.1 },
  { above: 90, upTo: 95, premium: 4 },
];
/** Added to the premium for an amortization over 25 years. */
export const CMHC_AMORTIZATION_SURCHARGE = 0.2;

export interface CanadaInsurance {
  /** Whether mortgage default insurance is required (less than 20% down). */
  required: boolean;
  /** Loan-to-value in percent, before the premium. */
  ltv: number;
  /** The longest insured amortization allowed: 25 years, or 30 for first-time buyers and new builds. */
  maxYears: number;
  /** The premium schedule's band for the loan-to-value, null when not required or not insurable. */
  band: CmhcPremiumBand | null;
  /** The surcharge added to the band's premium (0.20 over 25 years, else 0). */
  surcharge: number;
  /** Premium in percent of the loan (band + surcharge), null when not required or not insurable. */
  premiumPercent: number | null;
  premium: number;
  /** Why the mortgage cannot be insured as entered. */
  problems: string[];
}

export function canadaInsurance({ price, downPayment, years, extendedAmortization }: {
  price: number;
  downPayment: number;
  years: number;
  /** First-time buyer or a newly built home: insured amortizations of up to 30 years. */
  extendedAmortization: boolean;
}): CanadaInsurance {
  const loan = Math.max(0, price - downPayment);
  const ltv = price > 0 ? (loan / price) * 100 : 0;
  const maxYears = extendedAmortization ? CANADA_INSURED_EXTENDED_YEARS : CANADA_INSURED_MAX_YEARS;
  const required = price > 0 && loan > 0 && ltv > 80 + 1e-9;
  const none = { ltv, maxYears, band: null, surcharge: 0, premiumPercent: null, premium: 0 };
  if (!required) return { required: false, ...none, problems: [] };

  const problems: string[] = [];
  const minimum = canadaMinimumDownPayment(price);
  if (price >= CANADA_INSURED_PRICE_LIMIT) problems.push('Homes of $1.5 million or more cannot be insured, so they need at least 20% down.');
  else if (downPayment + 0.005 < minimum) problems.push('The down payment is below the minimum for this price.');
  if (years > maxYears) {
    problems.push(extendedAmortization
      ? `Insured mortgages are amortized over at most ${CANADA_INSURED_EXTENDED_YEARS} years.`
      : `Insured mortgages are amortized over at most ${CANADA_INSURED_MAX_YEARS} years, or ${CANADA_INSURED_EXTENDED_YEARS} for first-time buyers and new builds.`);
  }
  const band = CMHC_PREMIUMS.find((b) => ltv > b.above + 1e-9 && ltv <= b.upTo + 1e-9);
  if (problems.length || !band) return { required, ...none, problems };
  const surcharge = years > CANADA_INSURED_MAX_YEARS ? CMHC_AMORTIZATION_SURCHARGE : 0;
  const premiumPercent = band.premium + surcharge;
  return { required, ltv, maxYears, band, surcharge, premiumPercent, premium: (loan * premiumPercent) / 100, problems };
}

/** Provinces where provincial sales tax is charged on the premium (paid at closing, never added to the loan). */
export const PREMIUM_SALES_TAX_PROVINCES = new Set(['ON', 'QC', 'SK']);

export interface MortgageSummary {
  /** Price minus the down payment. */
  baseLoan: number;
  /** Base loan plus any insurance premium added to it. */
  loan: number;
  payment: number;
  months: number;
  totalInterest: number;
  totalPaid: number;
}

export function summarizeMortgage({ price, downPayment, annualPercent, years, compounding, premium = 0 }: {
  price: number;
  downPayment: number;
  annualPercent: number;
  years: number;
  compounding: Compounding;
  /** An insurance premium added to the loan. */
  premium?: number;
}): MortgageSummary {
  const baseLoan = Math.max(0, price - downPayment);
  const loan = baseLoan + premium;
  const months = Math.round(years * 12);
  const payment = monthlyPayment(loan, annualPercent, years, compounding);
  const totalPaid = payment * months;
  return { baseLoan, loan, payment, months, totalInterest: Math.max(0, totalPaid - loan), totalPaid };
}

/** U.S. lenders require private mortgage insurance on a conventional loan of more than 80% of the home's value. */
export const PMI_REQUIRED_ABOVE_LTV = 80;
/** Homeowners Protection Act: the borrower may ask to cancel PMI once the balance reaches 80% of the original value… */
export const PMI_CANCEL_REQUEST_LTV = 80;
/** …and it ends automatically when the balance is first scheduled to reach 78%, or at the middle of the amortization if that comes first. */
export const PMI_AUTOMATIC_END_LTV = 78;

/** Whether a U.S. conventional loan needs private mortgage insurance (less than 20% down). */
export function pmiRequired(price: number, downPayment: number): boolean {
  return price > 0 && ((price - downPayment) / price) * 100 > PMI_REQUIRED_ABOVE_LTV + 1e-9;
}

export interface PrivateMortgageInsurance {
  /** The monthly premium: the person's yearly rate × the loan ÷ 12. */
  monthly: number;
  /** The payment after which the scheduled balance is first at most 80% of the price: the borrower may ask to cancel. */
  cancelRequestAfter: number;
  /** Payments that include it: until the scheduled balance first reaches 78% of the price, or the middle of the amortization. */
  months: number;
  /** Whether it ends at the middle of the amortization, before the balance reaches 78%. */
  endsAtMidpoint: boolean;
  total: number;
}

/**
 * Borrower-paid monthly PMI at the rate the person's lender quotes (never suggested: lenders price it by credit
 * score and loan-to-value), on the original loan, until the Homeowners Protection Act ends it on the loan's
 * schedule. Payments ahead of schedule would end it sooner; they are not modelled.
 */
export function privateMortgageInsurance({ price, loan, annualPercent, years, pmiPercent }: {
  price: number;
  loan: number;
  annualPercent: number;
  years: number;
  /** Yearly premium in percent of the loan. */
  pmiPercent: number;
}): PrivateMortgageInsurance {
  const months = Math.round(years * 12);
  const midpoint = Math.ceil(months / 2);
  const reaches = (ltv: number) => {
    const target = (price * ltv) / 100 + 1e-6;
    for (let paid = 0; paid < months; paid += 1) if (balanceAfter(loan, annualPercent, years, 'monthly', paid) <= target) return paid;
    return months;
  };
  const automatic = reaches(PMI_AUTOMATIC_END_LTV);
  const monthly = (loan * pmiPercent) / 100 / 12;
  const paidMonths = Math.min(automatic, midpoint);
  return {
    monthly,
    cancelRequestAfter: Math.min(reaches(PMI_CANCEL_REQUEST_LTV), midpoint),
    months: paidMonths,
    endsAtMidpoint: automatic > midpoint,
    total: monthly * paidMonths,
  };
}
