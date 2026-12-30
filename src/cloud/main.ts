// One shop: SITE_ID, SITE_TOKEN, PRODUCT. Several shops: SITES_FILE with [{"id","token","product"}].
import { readFileSync } from 'node:fs';
import { EventStore } from '../core/events.ts';
import { PRODUCTS } from '../hub/server.ts';
import { createCloud } from './server.ts';

const { SITE_ID, SITE_TOKEN, PRODUCT, SITES_FILE, PORT = '4200', DB_PATH = 'cloud.db' } = process.env;
const sites: { id: string; token: string; product?: keyof typeof PRODUCTS }[] = SITES_FILE
  ? JSON.parse(readFileSync(SITES_FILE, 'utf8'))
  : [{ id: SITE_ID, token: SITE_TOKEN, product: PRODUCT }];
if (!sites.every((s) => s.id && s.token?.length >= 16)) throw new Error('Every site needs an id and a token of 16 characters or more');
const store = new EventStore(DB_PATH, { siteId: 'cloud', deviceId: 'cloud' });
createCloud(
  store,
  new Map(sites.map((s) => [s.token, s.id])),
  new Map(sites.filter((s) => s.product).map((s) => [s.id, s.product!])),
).listen(Number(PORT), () => console.log(`cloud on ${PORT} (put it behind HTTPS)`));
