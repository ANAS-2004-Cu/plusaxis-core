// Receives events from shops, gives them back for a restore, and shows the owner headline numbers.
// Each shop has its own token and can only touch its own data.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { EventStore, type Event } from '../core/events.ts';
import { readJson, sendJson } from '../core/http.ts';
import { PRODUCTS } from '../hub/server.ts';

const valid = (e: any, siteId: string): e is Event =>
  e && e.siteId === siteId &&
  ['id', 'deviceId', 'actor', 'type'].every((k) => typeof e[k] === 'string') &&
  Number.isSafeInteger(e.seq) && Number.isSafeInteger(e.at) &&
  typeof e.payload === 'object' && e.payload !== null;

export function createCloud(store: EventStore, tokens: Map<string, string>, products = new Map<string, keyof typeof PRODUCTS>()) {
  const page = readFileSync(new URL('./web/dashboard.html', import.meta.url));
  const script = readFileSync(new URL('./web/dashboard.js', import.meta.url));
  const eventsOf = (siteId: string) => store.all().filter((e) => e.siteId === siteId);

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://cloud');
      if (req.method === 'GET' && url.pathname === '/') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page);
      if (req.method === 'GET' && url.pathname === '/dashboard.js') return res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }).end(script);
      const siteId = tokens.get(req.headers.authorization?.replace('Bearer ', '') ?? '');
      if (!siteId) return sendJson(res, 401, { error: 'unauthorized' });

      if (req.method === 'POST' && url.pathname === '/sync') {
        const { events } = await readJson(req, 5_000_000);
        if (!Array.isArray(events) || !events.every((e) => valid(e, siteId))) return sendJson(res, 400, { error: 'bad events' });
        store.ingest(events);
        return sendJson(res, 200, { accepted: events.map((e) => e.id) });
      }
      if (req.method === 'GET' && url.pathname === '/events') {
        const after = Number(url.searchParams.get('after') ?? 0);
        return sendJson(res, 200, { events: eventsOf(siteId).slice(after, after + 500) });
      }
      const product = products.get(siteId);
      if (req.method === 'GET' && url.pathname === '/summary' && product) {
        const copy = new EventStore(':memory:', { siteId, deviceId: 'cloud' });
        const events = eventsOf(siteId);
        copy.ingest(events);
        const app = PRODUCTS[product].create(copy);
        return sendJson(res, 200, { rows: app.summary(), last: events.at(-1)?.at ?? null });
      }
      sendJson(res, 404, { error: 'not found' });
    } catch {
      sendJson(res, 400, { error: 'bad request' });
    }
  });
}
