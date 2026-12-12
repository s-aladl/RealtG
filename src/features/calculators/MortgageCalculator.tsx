/**
 * Mortgage payments from the person's own price, down payment, rate and amortization. In Canada it also
 * applies the minimum down payment and CMHC's mortgage default insurance premiums; in the U.S., below 20%
 * down, private mortgage insurance at the rate the person's lender quotes. No rate is suggested: the
 * calculator waits for one. "How it's calculated" shows each step with the person's numbers.
 */
import { AlertTriangle } from 'lucide-react';
import {
  CANADA_INSURED_EXTENDED_YEARS, CANADA_INSURED_MAX_YEARS, balanceAfter, canadaInsurance, canadaMinimumDownPayment, pmiRequired, privateMortgageInsurance,
  summarizeMortgage, type Compounding,
} from '@/domain/finance/mortgage';
import type { CalculatorInputs } from '@/domain/models/workspace';
import type { CountryCode } from '@/domain/models/geo';
import { KindBadge } from '@/features/market/Tiles';
import { formatCurrency, formatNumber } from '@/i18n/format';
import { AmountField, CalculatorCard, MoreAbout, NumberField, ResultRow, SelectField, Waiting, parseAmount, type AmountReference } from './fields';
import { MortgageWorking } from './MortgageWorking';

export const DEFAULT_DOWN_PERCENT = '20';
export const defaultYears = (country: CountryCode) => (country === 'CA' ? CANADA_INSURED_MAX_YEARS : 30);
const YEARS = [10, 15, 20, 25, 30];
/** PMI rates above this (% a year) are flagged as not valid. */
const PMI_MAX_RATE = 5;

/** "8 yrs 10 mo" for a number of monthly payments. */
function shortDuration(months: number) {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return [years && `${years} yr${years === 1 ? '' : 's'}`, rest && `${rest} mo`].filter(Boolean).join(' ');
}

export function MortgageCalculator({ country, provinceCode, inputs, onChange, references, yearlyTax }: {
  country: CountryCode;
  /** Canada: the province, e.g. `ON` (sales tax on the insurance premium). */
  provinceCode: string | null;
  inputs: CalculatorInputs;
  onChange: (patch: Partial<CalculatorInputs>) => void;
  /** Amounts offered when the price box is clicked. */
  references: AmountReference[];
  /** The property tax calculator's yearly figure, when it has one. */
  yearlyTax: number | null;
}) {
  const canada = country === 'CA';
  const price = parseAmount(inputs.price);
  const downText = inputs.downPercent ?? DEFAULT_DOWN_PERCENT;
  const downPercent = parseAmount(downText);
  const rate = parseAmount(inputs.rate);
  const years = inputs.years ?? defaultYears(country);
  const compounding: Compounding = canada ? inputs.compounding ?? 'semi-annual' : 'monthly';
  const extended = !!inputs.extendedAmortization;

  const pmiText = inputs.pmiRate ?? '';
  const pmiTyped = parseAmount(pmiText);
  const pmiRate = pmiTyped != null && pmiTyped <= PMI_MAX_RATE ? pmiTyped : null;

  const downPayment = price != null && downPercent != null && downPercent <= 100 ? (price * downPercent) / 100 : null;
  const insurance = canada && price != null && downPayment != null ? canadaInsurance({ price, downPayment, years, extendedAmortization: extended }) : null;
  const minimum = canada && price ? canadaMinimumDownPayment(price) : null;
  const needsPmi = !canada && price != null && downPayment != null && pmiRequired(price, downPayment);
  const validRate = rate != null && rate <= 30 ? rate : null;
  // A mortgage CMHC can't insure as entered has no payment: showing one without the premium would mislead.
  const summary = price != null && downPayment != null && validRate != null && !insurance?.problems.length
    ? summarizeMortgage({ price, downPayment, annualPercent: validRate, years, compounding, premium: insurance?.premium ?? 0 })
    : null;
  const pmi = summary && price != null && validRate != null && needsPmi && pmiRate != null
    ? privateMortgageInsurance({ price, loan: summary.loan, annualPercent: validRate, years, pmiPercent: pmiRate })
    : null;
  const owedAfterFive = summary && validRate != null && years > 5 ? balanceAfter(summary.loan, validRate, years, compounding, 60) : null;
  const firstPayment = summary ? summary.payment + (pmi?.monthly ?? 0) : null;
  const money = (value: number) => formatCurrency(value, country);

  return (
    <CalculatorCard id="mortgage-calculator" title="Mortgage payment" sources={canada ? ['Your inputs', 'CMHC premium rates'] : ['Your inputs']} badge={<KindBadge kind="calculated" />}>
      <AmountField label="Home price" value={inputs.price ?? ''} onChange={(price) => onChange({ price })} references={references} country={country} placeholder="Price" />
      <div className="grid grid-cols-2 gap-2">
        <NumberField label="Down payment" suffix="%" value={downText} max={100} onChange={(downPercent) => onChange({ downPercent })}
          hint={downPayment != null ? `${money(downPayment)}${minimum != null ? ` · min ${money(minimum)}` : ''}` : undefined} />
        <NumberField label="Interest rate" suffix="%/yr" value={inputs.rate ?? ''} max={30} onChange={(rate) => onChange({ rate })} placeholder="Your rate" />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <SelectField label="Amortization" value={years} onChange={(years) => onChange({ years })} options={YEARS.map((value) => ({ value, label: `${value} years` }))} />
        {canada && (
          <SelectField<Compounding> label="Compounding" value={compounding} onChange={(compounding) => onChange({ compounding })}
            options={[{ value: 'semi-annual', label: 'Semi-annual' }, { value: 'monthly', label: 'Monthly' }]} />
        )}
        {needsPmi && (
          <NumberField label="PMI rate" suffix="%/yr" value={pmiText} max={PMI_MAX_RATE} onChange={(pmiRate) => onChange({ pmiRate })}
            placeholder="Lender’s rate" hint="Under 20% down" />
        )}
      </div>
      {canada && (
        <label className="flex items-center gap-2 text-[12.5px] text-ink-2"
          title={`Allows a ${CANADA_INSURED_EXTENDED_YEARS}-year amortization with less than 20% down (the premium then rises by 0.20%). It does not change the interest rate.`}>
          <input type="checkbox" className="accent-[var(--accent)]" checked={extended} onChange={(event) => onChange({ extendedAmortization: event.target.checked })} />
          First-time buyer or new build
        </label>
      )}

      {insurance?.problems.map((problem) => (
        <p key={problem} className="flex gap-1.5 rounded-md bg-warn-soft px-2.5 py-1.5 text-[12px] text-warn-ink" role="status">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {problem}
        </p>
      ))}

      {summary && firstPayment != null ? (
        <dl className="divide-y divide-line border-t border-line pt-1">
          <ResultRow strong label="Monthly payment" value={money(firstPayment)}
            note={pmi ? `${money(summary.payment)} after PMI ends` : needsPmi ? 'Without PMI' : undefined} />
          {yearlyTax != null && <ResultRow label="With property tax" value={money(firstPayment + yearlyTax / 12)} />}
          <ResultRow label="Loan" value={money(summary.baseLoan)} />
          {insurance?.premiumPercent != null && (
            <>
              <ResultRow label={`CMHC insurance (${formatNumber(insurance.premiumPercent, country, 2)}%)`} value={money(insurance.premium)} />
              <ResultRow label="Total mortgage" value={money(summary.loan)} />
            </>
          )}
          {needsPmi && (pmi ? (
            <ResultRow label="PMI" note={`${shortDuration(pmi.months)} · ${money(pmi.total)} in all`} value={`${money(pmi.monthly)}/mo`} />
          ) : (
            <ResultRow label="PMI" value={<span className="text-ink-3">{pmiText.trim() ? `Check the rate (0–${PMI_MAX_RATE}%)` : 'Enter your rate'}</span>} />
          ))}
          <ResultRow label={`Interest over ${years} years`} value={money(summary.totalInterest)} />
          {owedAfterFive != null && <ResultRow label="Owed after 5 years" value={money(owedAfterFive)} />}
        </dl>
      ) : !insurance?.problems.length && (
        <Waiting>{price != null && rate != null ? 'Check the down payment (0–100%) and the rate (0–30%).' : 'Enter a price and your interest rate.'}</Waiting>
      )}

      <MoreAbout title="How it’s calculated">
        <MortgageWorking country={country} provinceCode={provinceCode} price={price} downPercent={downPercent} downPayment={downPayment}
          rate={validRate} years={years} compounding={compounding} insurance={insurance} summary={summary}
          needsPmi={needsPmi} pmiRate={pmiRate} pmi={pmi} owedAfterFive={owedAfterFive} yearlyTax={yearlyTax} />
      </MoreAbout>
    </CalculatorCard>
  );
}
