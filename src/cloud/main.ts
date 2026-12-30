import { EventStore } from '../core/events.ts';
import { createCloud } from './server.ts';

const { SITE_ID, SITE_TOKEN, PORT = '4200', DB_PATH = 'cloud.db' } = process.env;
if (!SITE_ID || !SITE_TOKEN) throw new Error('Set SITE_ID and SITE_TOKEN');
const store = new EventStore(DB_PATH, { siteId: 'cloud', deviceId: 'cloud' });
createCloud(store, new Map([[SITE_TOKEN, SITE_ID]])).listen(Number(PORT), () => console.log(`cloud on ${PORT}`));
