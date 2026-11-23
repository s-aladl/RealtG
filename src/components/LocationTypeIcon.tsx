import { Building2, Globe, House, Layers, Mail, Map, MapPin, type LucideIcon } from 'lucide-react';
import type { LocationType } from '@/domain/models/geo';

const ICONS: Record<LocationType, LucideIcon> = {
  country: Globe,
  admin1: Map,
  county: Layers,
  metro: Layers,
  city: Building2,
  neighborhood: House,
  postal_code: Mail,
  address: MapPin,
};

export function LocationTypeIcon({ type, className = 'size-4' }: { type: LocationType; className?: string }) {
  const Icon = ICONS[type];
  return <Icon className={className} aria-hidden />;
}
