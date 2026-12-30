import type { EventStore } from '../core/events.ts';
import { serve } from '../core/hub.ts';
import { Lounge } from '../lounge/domain.ts';
import { Center } from '../centers/domain.ts';
import { Restaurant } from '../restaurant/domain.ts';
import { Pharmacy } from '../pharmacy/domain.ts';
import { Warehouse } from '../inventory/domain.ts';
import { Clinic } from '../clinic/domain.ts';
import { Contracting } from '../contracting/domain.ts';

export const PRODUCTS = {
  lounge: { create: (s: EventStore) => new Lounge(s), ui: new URL('../lounge/ui.js', import.meta.url) },
  centers: { create: (s: EventStore) => new Center(s), ui: new URL('../centers/ui.js', import.meta.url) },
  restaurant: { create: (s: EventStore) => new Restaurant(s), ui: new URL('../restaurant/ui.js', import.meta.url) },
  pharmacy: { create: (s: EventStore) => new Pharmacy(s), ui: new URL('../pharmacy/ui.js', import.meta.url) },
  inventory: { create: (s: EventStore) => new Warehouse(s), ui: new URL('../inventory/ui.js', import.meta.url) },
  clinic: { create: (s: EventStore) => new Clinic(s), ui: new URL('../clinic/ui.js', import.meta.url) },
  contracting: { create: (s: EventStore) => new Contracting(s), ui: new URL('../contracting/ui.js', import.meta.url) },
};

export function createHub(store: EventStore, product: keyof typeof PRODUCTS = 'lounge', opts: { setupCode?: string; tls?: { key: Buffer; cert: Buffer }; sync?: boolean } = {}) {
  const { create, ui } = PRODUCTS[product];
  return serve(create(store), ui, opts);
}
