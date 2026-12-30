import type { EventStore } from '../core/events.ts';
import { serve } from '../core/hub.ts';
import { Lounge } from '../lounge/domain.ts';
import { Center } from '../centers/domain.ts';

export const PRODUCTS = {
  lounge: { create: (s: EventStore) => new Lounge(s), page: new URL('./web/index.html', import.meta.url) },
  centers: { create: (s: EventStore) => new Center(s), page: new URL('../centers/web/index.html', import.meta.url) },
};

export function createHub(store: EventStore, product: keyof typeof PRODUCTS = 'lounge') {
  const { create, page } = PRODUCTS[product];
  return serve(create(store), page);
}
