import { readFileSync } from 'node:fs';
import { EventStore } from '../core/events.ts';
import { pushPending } from '../core/sync.ts';
import { backup } from '../core/backup.ts';
import { createHub, PRODUCTS } from './server.ts';

const env = process.env;
const product = (process.argv[2] ?? env.PRODUCT ?? 'lounge') as keyof typeof PRODUCTS;
if (!Object.hasOwn(PRODUCTS, product)) throw new Error(`PRODUCT must be one of: ${Object.keys(PRODUCTS).join(', ')}`);
const store = new EventStore(env.DB_PATH ?? `${product}.db`, { siteId: env.SITE_ID ?? 'site-1', deviceId: env.DEVICE_ID ?? 'hub' });
const port = Number(env.PORT ?? 4100);

const tls = env.TLS_KEY && env.TLS_CERT ? { key: readFileSync(env.TLS_KEY), cert: readFileSync(env.TLS_CERT) } : undefined;
createHub(store, product, { setupCode: env.SETUP_CODE, tls, sync: !!(env.CLOUD_URL && env.SITE_TOKEN) }).listen(port, env.HOST, () => console.log(`PlusAxis ${product}: ${tls ? 'https' : 'http'}://localhost:${port}`));

// A copy at every start and every six hours.
const copy = () => {
  try {
    backup(store, env.BACKUP_DIR ?? 'backups', product);
  } catch (err) {
    console.error('backup failed:', (err as Error).message);
  }
};
copy();
setInterval(copy, 6 * 3_600_000);

if (env.CLOUD_URL && env.SITE_TOKEN) {
  const loop = async () => {
    try {
      await pushPending(store, env.CLOUD_URL!, env.SITE_TOKEN!);
    } catch (err) {
      console.warn((err as Error).message); // offline is normal; try again later
    }
    setTimeout(loop, 10_000);
  };
  loop();
}
