/**
 * Key figures for Canadian locations, from Statistics Canada (and CMHC) tables. Each comes from the
 * most local matched area that publishes it and names every table it uses.
 */
import type { Highlight, TopicOrder } from '@/domain/statistics/series';

const STRUCTURE_TOTAL = { 'Structural type of dwelling': 'Total - Structural type of dwelling', 'Condominium status': 'Total - Condominium status' };
const ALL_DWELLINGS = { 'Structural type of dwelling': 'Total - Structural type of dwelling' };

export const STATCAN_HIGHLIGHTS: Highlight[] = [
  { id: 'income', label: 'Median household income', metric: 'median_household_total_income', note: 'Before tax, 2020 constant dollars (census)' },
  { id: 'assessment', label: 'Median assessment value', metric: 'median_assessment_value', dimensions: { 'Period of construction': 'Total, all periods of construction' }, note: 'Residential properties (property assessments)' },
  { id: 'home-value', label: 'Median home value (owner estimate)', metric: 'median_owner_estimated_dwelling_value', dimensions: ALL_DWELLINGS, note: 'Owners’ own estimates (census)' },
  { id: 'value-to-income', label: 'Home value to household income', metric: 'median_owner_estimated_dwelling_value', dimensions: ALL_DWELLINGS,
    calculation: { kind: 'ratio', divideBy: 'median_household_total_income' }, note: 'Median home value ÷ median household income (census)' },
  { id: 'nhpi', label: 'New housing price index', metric: 'new_housing_price_index', note: 'New homes, house and land; December 2016 = 100' },
  { id: 'rent', label: 'Average rent, 2 bedrooms', metric: 'average_rent', dimensions: { 'Type of unit': 'Two bedroom units' }, note: 'Purpose-built rental rows and apartments, 3+ units (CMHC)' },
  { id: 'asking-rent', label: 'Average asking rent, 2-bedroom apartment', metric: 'average_asking_rent', dimensions: { 'Rental unit type': 'Apartment - 2 bedrooms' }, note: 'Advertised rents (experimental)' },
  { id: 'vacancy', label: 'Rental vacancy rate, all units', metric: 'rental_vacancy_rate', note: 'Overall rate across all bedroom types and all buildings in CMHC’s rental survey (purpose-built rentals, 3+ units)' },
  { id: 'owners', label: 'Households that own their home', metric: 'private_households', source: '98-10-0239-01',
    dimensions: { Tenure: 'Owner', ...STRUCTURE_TOTAL }, calculation: { kind: 'share', of: { Tenure: 'Total - Tenure', ...STRUCTURE_TOTAL } }, note: 'Owner households ÷ all private households (census)' },
  { id: 'shelter-cost', label: 'Spending 30%+ of income on shelter', metric: 'private_households', source: '98-10-0252-01',
    dimensions: { Tenure: 'Total - Tenure', 'Shelter-cost-to-income ratio': 'Spending 30% or more of income on shelter costs' },
    calculation: { kind: 'share', of: { Tenure: 'Total - Tenure', 'Shelter-cost-to-income ratio': 'Total - Shelter-cost-to-income ratio' } }, note: 'Share of private households (census)' },
  { id: 'population', label: 'Population', metric: 'population', newest: true, note: 'Newest published estimate or census count' },
  { id: 'starts', label: 'Housing starts, last 12 months', metric: 'housing_starts', dimensions: { 'Type of unit': 'Total units' }, calculation: { kind: 'sum12' },
    alongside: { label: 'Under construction', metric: 'housing_under_construction', dimensions: { 'Type of unit': 'Total units' } }, note: 'Sum of monthly starts, all dwelling types (CMHC)' },
];

export const STATCAN_TOPIC_ORDER: TopicOrder = [
  { topic: 'prices', label: 'Prices and values' },
  { topic: 'rent', label: 'Rent' },
  { topic: 'income', label: 'Household income' },
  { topic: 'affordability', label: 'Affordability' },
  { topic: 'ownership', label: 'Homeownership and dwellings' },
  { topic: 'property', label: 'Residential properties' },
  { topic: 'population', label: 'Population and dwellings' },
  { topic: 'construction', label: 'Construction' },
];
