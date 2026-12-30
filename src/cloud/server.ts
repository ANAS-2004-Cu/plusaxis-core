// Receives events from shops. Each shop has its own token and can only write its own data.
import { createServer } from 'node:http';
import type { Event, EventStore } from '../core/events.ts';
import { readJson, sendJson } from '../core/http.ts';

const valid = (e: any, siteId: string): e is Event =>
  e && e.siteId === siteId &&
  ['id', 'deviceId', 'actor', 'type'].every((k) => typeof e[k] === 'string') &&
  Number.isSafeInteger(e.seq) && Number.isSafeInteger(e.at) &&
  typeof e.payload === 'object' && e.payload !== null;

export function createCloud(store: EventStore, tokens: Map<string, string>) {
  return createServer(async (req, res) => {
    try {
      if (req.method !== 'POST' || req.url !== '/sync') return sendJson(res, 404, { error: 'not found' });
      const siteId = tokens.get(req.headers.authorization?.replace('Bearer ', '') ?? '');
      if (!siteId) return sendJson(res, 401, { error: 'unauthorized' });
      const { events } = await readJson(req, 5_000_000);
      if (!Array.isArray(events) || !events.every((e) => valid(e, siteId))) return sendJson(res, 400, { error: 'bad events' });
      store.ingest(events);
      sendJson(res, 200, { accepted: events.map((e) => e.id) });
    } catch {
      sendJson(res, 400, { error: 'bad request' });
    }
  });
}
