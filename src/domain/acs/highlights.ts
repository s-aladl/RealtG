/**
 * Key figures for U.S. locations, from ACS 5-year estimates. Each comes from the most local
 * matched area that publishes it and names every table it uses. Calculated figures (shares,
 * ratios) only combine values of one area and period; a figure whose inputs are not all
 * published stays unavailable. Changes compare non-overlapping 5-year periods, in each
 * period's own inflation-adjusted dollars (not adjusted between periods).
 */
import type { Highlight } from '@/domain/statistics/series';

const TENURE_TOTAL = { Tenure: 'Total' };

export const ACS_HIGHLIGHTS: Highlight[] = [
  { id: 'income', label: 'Median household income', metric: 'median_household_income', note: 'All households, in dollars of the period’s last year' },
  { id: 'home-value', label: 'Median home value', metric: 'median_home_value', note: 'Owner-occupied homes, owners’ own estimates' },
  { id: 'value-to-income', label: 'Home value to household income', metric: 'median_home_value', calculation: { kind: 'ratio', divideBy: 'median_household_income' },
    note: 'Median home value ÷ median household income, same period' },
  { id: 'owner-costs', label: 'Monthly owner costs, with a mortgage', metric: 'median_owner_costs', dimensions: { 'Mortgage status': 'With a mortgage' },
    note: 'Median of mortgage, taxes, insurance, utilities and fees' },
  { id: 'property-taxes', label: 'Median real estate taxes paid', metric: 'median_real_estate_taxes', dimensions: { 'Mortgage status': 'Total' },
    note: 'Yearly, owner-occupied homes' },
  { id: 'rent', label: 'Median gross rent', metric: 'median_gross_rent', note: 'Rent plus utilities, renter-occupied homes' },
  { id: 'rent-2br', label: 'Median gross rent, 2 bedrooms', metric: 'median_gross_rent_by_bedrooms', dimensions: { Bedrooms: '2 bedrooms' }, note: 'Rent plus utilities, renter-occupied homes' },
  { id: 'vacancy', label: 'Rental vacancy rate', metric: 'rental_vacancy_rate', note: 'Share of the rental inventory vacant for rent' },
  { id: 'homeowner-vacancy', label: 'Homeowner vacancy rate', metric: 'homeowner_vacancy_rate', note: 'Share of the homeowner inventory vacant for sale' },
  { id: 'rent-to-income', label: 'Rent as a share of income', metric: 'median_rent_to_income', note: 'Median gross rent as a percentage of household income, renters' },
  { id: 'owners', label: 'Homes occupied by their owners', metric: 'occupied_housing_units', source: 'B25003',
    dimensions: { Tenure: 'Owner occupied' }, calculation: { kind: 'share', of: TENURE_TOTAL }, note: 'Owner-occupied ÷ all occupied homes' },
  { id: 'population', label: 'Population', metric: 'population', note: 'Total population' },
  { id: 'year-built', label: 'Median year built', metric: 'median_year_built', note: 'All homes, occupied or vacant' },
];

export const ACS_TOPIC_ORDER = [
  { topic: 'prices', label: 'Home values' },
  { topic: 'rent', label: 'Rent and vacancy' },
  { topic: 'income', label: 'Household income' },
  { topic: 'affordability', label: 'Affordability and owner costs' },
  { topic: 'ownership', label: 'Homeownership' },
  { topic: 'property', label: 'Homes' },
  { topic: 'population', label: 'Population and households' },
];
