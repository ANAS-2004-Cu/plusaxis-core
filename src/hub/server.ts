import type { EventStore } from '../core/events.ts';
import { serve } from '../core/hub.ts';
import { Lounge } from '../lounge/domain.ts';
import { Center } from '../centers/domain.ts';

export const PRODUCTS = {
  lounge: { create: (s: EventStore) => new Lounge(s), ui: new URL('../lounge/ui.js', import.meta.url) },
  centers: { create: (s: EventStore) => new Center(s), ui: new URL('../centers/ui.js', import.meta.url) },
};

export function createHub(store: EventStore, product: keyof typeof PRODUCTS = 'lounge', opts: { setupCode?: string } = {}) {
  const { create, ui } = PRODUCTS[product];
  return serve(create(store), ui, opts);
}
