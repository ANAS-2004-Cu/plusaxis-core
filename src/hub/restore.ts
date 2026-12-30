// Rebuilds a new main computer from the cloud copy. Refuses to touch a database that has data.
import { EventStore } from '../core/events.ts';

export async function restore(store: EventStore, cloudUrl: string, token: string): Promise<number> {
  if (store.count() > 0) throw new Error('الاسترجاع بيتعمل على قاعدة بيانات فاضية بس');
  let total = 0;
  for (;;) {
    const res = await fetch(new URL('/events?after=' + total, cloudUrl), { headers: { authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`restore failed: HTTP ${res.status}`);
    const { events } = (await res.json()) as { events: any[] };
    if (!events.length) return total;
    if (!events.every((e) => e.siteId === store.siteId)) throw new Error('SITE_ID مختلف عن اللي في السحابة');
    store.ingest(events);
    total += events.length;
  }
}

if (import.meta.main ?? process.argv[1]?.endsWith('restore.ts')) {
  const env = process.env;
  const product = process.argv[2] ?? env.PRODUCT;
  if (!product || !env.CLOUD_URL || !env.SITE_TOKEN) throw new Error('usage: CLOUD_URL=... SITE_TOKEN=... SITE_ID=... npm run restore -- <product>');
  const store = new EventStore(env.DB_PATH ?? `${product}.db`, { siteId: env.SITE_ID ?? 'site-1', deviceId: env.DEVICE_ID ?? 'hub' });
  console.log(`restored ${await restore(store, env.CLOUD_URL, env.SITE_TOKEN)} events`);
}
