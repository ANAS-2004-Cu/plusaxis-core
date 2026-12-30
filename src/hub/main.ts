import { EventStore } from '../core/events.ts';
import { pushPending } from '../core/sync.ts';
import { createHub } from './server.ts';

const env = process.env;
const store = new EventStore(env.DB_PATH ?? 'hub.db', { siteId: env.SITE_ID ?? 'site-1', deviceId: env.DEVICE_ID ?? 'hub' });
const port = Number(env.PORT ?? 4100);

createHub(store).listen(port, () => console.log(`PlusAxis hub: http://localhost:${port}`));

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
