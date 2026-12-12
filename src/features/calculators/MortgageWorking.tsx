/**
 * The mortgage calculator's "How it's calculated": every step with the person's own numbers, from the same
 * domain functions that produce the results. Canada adds CMHC's premium schedule (their band highlighted) and
 * what the first-time buyer or new build box does; the U.S. shows when PMI ends.
 */
import type { ReactNode } from 'react';
import {
  CANADA_INSURED_EXTENDED_YEARS, CANADA_INSURED_MAX_YEARS, CMHC_AMORTIZATION_SURCHARGE, CMHC_PREMIUMS, PMI_AUTOMATIC_END_LTV, PMI_CANCEL_REQUEST_LTV,
  PREMIUM_SALES_TAX_PROVINCES, canadaInsurance, canadaMinimumDownPayment, canadaMinimumDownPaymentParts, monthlyRate, summarizeMortgage,
  type CanadaInsurance, type CmhcPremiumBand, type Compounding, type MortgageSummary, type PrivateMortgageInsurance,
} from '@/domain/finance/mortgage';
import type { CountryCode } from '@/domain/models/geo';
import { formatCurrency, formatNumber } from '@/i18n/format';

export interface MortgageWorkingProps {
  country: CountryCode;
  /** Canada: the province, e.g. `ON` (sales tax on the insurance premium). */
  provinceCode: string | null;
  price: number | null;
  downPercent: number | null;
  downPayment: number | null;
  /** The yearly rate entered, when valid. */
  rate: number | null;
  years: number;
  compounding: Compounding;
  insurance: CanadaInsurance | null;
  summary: MortgageSummary | null;
  /** U.S.: PMI applies (less than 20% down); `pmi` is its cost once the person entered their lender's rate. */
  needsPmi: boolean;
  pmiRate: number | null;
  pmi: PrivateMortgageInsurance | null;
  owedAfterFive: number | null;
  yearlyTax: number | null;
}

/** As many decimals as the person typed (at most 3): 10 → "10", 4.79 → "4.79". */
const typedDigits = (value: number) => Math.min(3, (String(value).split('.')[1] ?? '').length);

function formatters(country: CountryCode) {
  return {
    money: (value: number) => formatCurrency(value, country),
    cents: (value: number) => formatCurrency(value, country, { fractionDigits: 2 }),
    percent: (value: number, digits = typedDigits(value)) => `${formatNumber(value, country, digits)}%`,
    band: (band: CmhcPremiumBand) => `${formatNumber(band.above + 0.01, country, 2)}–${formatNumber(band.upTo, country, 0)}%`,
  };
}

function Step({ title, children }: { title: string; children: ReactNode }) {
  return (
    <li className="space-y-0.5 pl-0.5">
      <p className="font-medium text-ink-2">{title}</p>
      {children}
    </li>
  );
}

const Line = ({ children }: { children: ReactNode }) => <p className="tabular break-words">{children}</p>;
const Value = ({ children }: { children: ReactNode }) => <span className="font-medium text-ink">{children}</span>;

/** "8 years 10 months" for a number of monthly payments. */
function duration(months: number) {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return [years && `${years} year${years === 1 ? '' : 's'}`, rest && `${rest} month${rest === 1 ? '' : 's'}`].filter(Boolean).join(' ');
}

export function MortgageWorking(props: MortgageWorkingProps) {
  const { country, price, downPercent, downPayment, rate, years, compounding, insurance, summary, needsPmi, pmiRate, pmi, owedAfterFive, yearlyTax } = props;
  const canada = country === 'CA';
  const { money, cents, percent, band } = formatters(country);
  if (price == null || downPayment == null || downPercent == null || price <= 0) {
    return (
      <div className="space-y-3">
        <p>Enter a price and your interest rate to see each step with your numbers.</p>
        {canada && <CmhcSchedule country={country} insurance={null} />}
        {canada && <ExtendedAmortization {...props} />}
      </div>
    );
  }

  const loan = Math.max(0, price - downPayment);
  const ltv = (loan / price) * 100;
  const parts = canada ? canadaMinimumDownPaymentParts(price) : [];
  const i = summary && rate != null ? monthlyRate(rate, compounding) : null;
  const payment = summary?.payment ?? 0;

  return (
    <div className="space-y-3">
      <ol className="list-decimal space-y-2 pl-4 marker:text-ink-3">
        <Step title="Down payment">
          <Line>{money(price)} × {percent(downPercent)} = <Value>{money(downPayment)}</Value></Line>
          {parts.length > 0 && (
            <Line>Minimum: {parts.map((part) => `${percent(part.percent)} × ${money(part.of)}`).join(' + ')} = {money(canadaMinimumDownPayment(price))}</Line>
          )}
        </Step>

        <Step title="Loan">
          <Line>{money(price)} − {money(downPayment)} = <Value>{money(loan)}</Value></Line>
          <Line>Loan-to-value: {money(loan)} ÷ {money(price)} = <Value>{percent(ltv, 2)}</Value></Line>
        </Step>

        {canada && insurance && (
          <Step title="CMHC mortgage insurance">
            {!insurance.required ? (
              <Line>Not needed: the loan is 80% of the price or less (20% or more down).</Line>
            ) : insurance.band && insurance.premiumPercent != null ? (
              <>
                <Line>Required: the loan is over 80% of the price (less than 20% down).</Line>
                <Line>
                  {band(insurance.band)} band: {percent(insurance.band.premium, 2)}
                  {insurance.surcharge > 0 && <> + {percent(insurance.surcharge, 2)} for over {CANADA_INSURED_MAX_YEARS} years = {percent(insurance.premiumPercent, 2)}</>}
                </Line>
                <Line>Premium: {money(loan)} × {percent(insurance.premiumPercent, 2)} = <Value>{money(insurance.premium)}</Value></Line>
                <Line>Added to the loan: {money(loan)} + {money(insurance.premium)} = <Value>{money(loan + insurance.premium)}</Value></Line>
                {props.provinceCode && PREMIUM_SALES_TAX_PROVINCES.has(props.provinceCode) && (
                  <Line>Provincial sales tax on the premium is paid at closing; it is not added to the loan or included here.</Line>
                )}
              </>
            ) : (
              <Line>Required (the loan is over 80% of the price), but this mortgage can’t be insured as entered (see above), so no payment is shown.</Line>
            )}
          </Step>
        )}

        {summary && i != null && rate != null && (
          <>
            <Step title="Monthly interest rate (i)">
              {compounding === 'semi-annual' ? (
                <>
                  <Line>Fixed rates in Canada compound twice a year; this is the monthly rate with the same yearly effect:</Line>
                  <Line>(1 + {percent(rate)} ÷ 2)<sup>1/6</sup> − 1 = <Value>{percent(i * 100, 4)}</Value></Line>
                </>
              ) : (
                <Line>{percent(rate)} ÷ 12 = <Value>{percent(i * 100, 4)}</Value></Line>
              )}
            </Step>

            <Step title={needsPmi ? 'Principal and interest' : 'Monthly payment'}>
              {i === 0 ? (
                <Line>{money(summary.loan)} ÷ {summary.months} payments = <Value>{cents(payment)}</Value></Line>
              ) : (
                <>
                  <Line>P × i ÷ (1 − (1 + i)<sup>−n</sup>)</Line>
                  <Line>P = {money(summary.loan)}, i = {percent(i * 100, 4)}, n = {years} × 12 = {summary.months}</Line>
                  <Line>= <Value>{cents(payment)}</Value></Line>
                </>
              )}
            </Step>

            {needsPmi && price != null && (
              <Step title="Private mortgage insurance (PMI)">
                <Line>Required on a conventional loan of over 80% of the price (less than 20% down).</Line>
                {pmi && pmiRate != null ? (
                  <>
                    <Line>{money(loan)} × {percent(pmiRate)} ÷ 12 = <Value>{cents(pmi.monthly)}</Value> a month</Line>
                    {pmi.endsAtMidpoint ? (
                      <Line>The balance is still above {PMI_AUTOMATIC_END_LTV}% of the price halfway through the loan, so it ends there: after payment {pmi.months} ({duration(pmi.months)}).</Line>
                    ) : (
                      <>
                        <Line>
                          It ends automatically when the balance is scheduled to reach {PMI_AUTOMATIC_END_LTV}% of the price ({money((price * PMI_AUTOMATIC_END_LTV) / 100)}):
                          after payment {pmi.months} ({duration(pmi.months)}).
                        </Line>
                        <Line>You can ask your lender to cancel it at {PMI_CANCEL_REQUEST_LTV}% ({money((price * PMI_CANCEL_REQUEST_LTV) / 100)}): after payment {pmi.cancelRequestAfter}.</Line>
                      </>
                    )}
                    <Line>{cents(pmi.monthly)} × {pmi.months} = <Value>{money(pmi.total)}</Value> in all</Line>
                    <Line>Monthly payment while it lasts: {cents(payment)} + {cents(pmi.monthly)} = <Value>{money(payment + pmi.monthly)}</Value></Line>
                  </>
                ) : (
                  <Line>Enter the yearly rate your lender quotes. It depends on credit score and loan-to-value, so none is suggested.</Line>
                )}
              </Step>
            )}

            <Step title={`Interest over ${years} years`}>
              <Line>{cents(payment)} × {summary.months} − {money(summary.loan)} = <Value>{money(summary.totalInterest)}</Value></Line>
            </Step>

            {owedAfterFive != null && (
              <Step title="Owed after 5 years">
                {i === 0 ? (
                  <Line>{money(summary.loan)} − {cents(payment)} × 60 = <Value>{money(owedAfterFive)}</Value></Line>
                ) : (
                  <Line>P × (1 + i)<sup>60</sup> − {cents(payment)} × ((1 + i)<sup>60</sup> − 1) ÷ i = <Value>{money(owedAfterFive)}</Value></Line>
                )}
              </Step>
            )}

            {yearlyTax != null && (
              <Step title="With property tax">
                <Line>
                  {cents(payment)}{pmi ? <> + {cents(pmi.monthly)} PMI</> : null} + {money(yearlyTax)} ÷ 12 = <Value>{money(payment + (pmi?.monthly ?? 0) + yearlyTax / 12)}</Value>
                </Line>
              </Step>
            )}
          </>
        )}
      </ol>
      {!summary && (insurance?.problems.length ?? 0) === 0 && <p>Enter your interest rate to see the payment steps.</p>}

      {canada && <CmhcSchedule country={country} insurance={insurance} />}
      {canada && <ExtendedAmortization {...props} />}
      <p>
        An estimate, not a lender’s quote. {canada ? '' : 'For a conventional loan; FHA and VA loans charge their own fees instead. '}
        Homeowners insurance is not included.
      </p>
    </div>
  );
}

/** CMHC's premiums for less than 20% down, with the band the entered mortgage falls in highlighted. */
function CmhcSchedule({ country, insurance }: { country: CountryCode; insurance: CanadaInsurance | null }) {
  const { percent, band } = formatters(country);
  const row = (yours: boolean) => (yours ? 'bg-accent-soft font-medium text-ink' : '');
  return (
    <div className="space-y-1">
      <p className="font-medium text-ink-2">CMHC premiums</p>
      <table className="tabular w-full">
        <thead>
          <tr className="text-left text-ink-3">
            <th className="px-1.5 py-0.5 font-normal">Loan-to-value</th>
            <th className="px-1.5 py-0.5 text-right font-normal">Premium</th>
          </tr>
        </thead>
        <tbody>
          {CMHC_PREMIUMS.map((premium) => (
            <tr key={premium.upTo} className={row(insurance?.band === premium)}>
              <td className="px-1.5 py-0.5">{band(premium)}{insurance?.band === premium ? ' · yours' : ''}</td>
              <td className="px-1.5 py-0.5 text-right">{percent(premium.premium, 2)}</td>
            </tr>
          ))}
          <tr className={row(!!insurance?.surcharge)}>
            <td className="px-1.5 py-0.5">Amortization over {CANADA_INSURED_MAX_YEARS} years</td>
            <td className="px-1.5 py-0.5 text-right">+{percent(CMHC_AMORTIZATION_SURCHARGE, 2)}</td>
          </tr>
        </tbody>
      </table>
      <p>
        Required when the loan is over 80% of the price; none at 80% or less. Homes of $1.5 million or more can’t be insured.
        The premium is added to the loan, so interest is paid on it too.
      </p>
    </div>
  );
}

/** What the "First-time buyer or new build" box changes, with the person's numbers at 25 and 30 years. */
function ExtendedAmortization({ country, price, downPayment, rate, years, compounding }: MortgageWorkingProps) {
  const { money, percent } = formatters(country);
  const option = (optionYears: number) => {
    if (price == null || downPayment == null || rate == null) return null;
    const insurance = canadaInsurance({ price, downPayment, years: optionYears, extendedAmortization: true });
    if (!insurance.required || insurance.premiumPercent == null) return null;
    const summary = summarizeMortgage({ price, downPayment, annualPercent: rate, years: optionYears, compounding, premium: insurance.premium });
    return { years: optionYears, premiumPercent: insurance.premiumPercent, payment: summary.payment, interest: summary.totalInterest };
  };
  const options = [option(CANADA_INSURED_MAX_YEARS), option(CANADA_INSURED_EXTENDED_YEARS)];
  const compare = options.every(Boolean) ? (options as NonNullable<(typeof options)[number]>[]) : null;
  return (
    <div className="space-y-1">
      <p className="font-medium text-ink-2">“First-time buyer or new build”</p>
      <p>
        It does not change the interest rate or CMHC’s premium rates. With less than 20% down, it raises the longest amortization from
        {' '}{CANADA_INSURED_MAX_YEARS} to {CANADA_INSURED_EXTENDED_YEARS} years, and choosing {CANADA_INSURED_EXTENDED_YEARS} years adds
        {' '}{percent(CMHC_AMORTIZATION_SURCHARGE, 2)} to the premium: a lower payment, more interest. With 20% or more down there is no
        insurance, so it changes nothing.
      </p>
      {compare && (
        <table className="tabular w-full">
          <thead>
            <tr className="text-left text-ink-3">
              <th className="px-1.5 py-0.5 font-normal">Your numbers</th>
              <th className="px-1.5 py-0.5 text-right font-normal">Premium</th>
              <th className="px-1.5 py-0.5 text-right font-normal">Payment</th>
              <th className="px-1.5 py-0.5 text-right font-normal">Interest</th>
            </tr>
          </thead>
          <tbody>
            {compare.map((entry) => (
              <tr key={entry.years} className={entry.years === years ? 'bg-accent-soft font-medium text-ink' : ''}>
                <td className="px-1.5 py-0.5">{entry.years} years</td>
                <td className="px-1.5 py-0.5 text-right">{percent(entry.premiumPercent, 2)}</td>
                <td className="px-1.5 py-0.5 text-right">{money(entry.payment)}</td>
                <td className="px-1.5 py-0.5 text-right">{money(entry.interest)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p>
        It applies when at least one borrower has never bought a home, has not lived in a home they or their spouse or partner owned in
        the last four years, or has recently separated; or when the home is newly built and has never been lived in.
      </p>
    </div>
  );
}
