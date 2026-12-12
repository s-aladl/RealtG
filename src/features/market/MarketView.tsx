/**
 * The Market analytics tab: the country's statistics in the middle (an `@container`, so its tile grids follow
 * its width) and the calculators panel on the right, like the listings tab's sources panel.
 */
import { SidePanel } from '@/components/SidePanel';
import type { SearchRadius, SourceLocation } from '@/domain/models/geo';
import { CalculatorsPanel } from '@/features/calculators/CalculatorsPanel';
import { CanadaStatistics } from './CanadaStatistics';
import { UnitedStatesStatistics } from './UnitedStatesStatistics';

export function MarketView({ location, radius, panelOpen, onPanelOpenChange }: {
  location: SourceLocation;
  radius: SearchRadius | null;
  /** Whether the calculators drawer is open (screens narrower than the three-panel layout). */
  panelOpen: boolean;
  onPanelOpenChange: (open: boolean) => void;
}) {
  return (
    <div className="flex items-start">
      <div className="@container min-w-0 flex-1">
        {location.countryCode === 'CA' ? <CanadaStatistics location={location} /> : <UnitedStatesStatistics location={location} radius={radius} />}
      </div>
      <SidePanel label="Calculators" open={panelOpen} onOpenChange={onPanelOpenChange}>
        {/* Remount per location: the municipality and assessed value belong to the location. */}
        <CalculatorsPanel key={location.id} location={location} radius={radius} onClose={panelOpen ? () => onPanelOpenChange(false) : undefined} />
      </SidePanel>
    </div>
  );
}
