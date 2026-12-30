// The shop's main computer: serves the screen to every device on the local network.
import { createServer, type IncomingMessage } from 'node:http';
import { readFileSync } from 'node:fs';
import type { EventStore } from '../core/events.ts';
import { Sessions } from '../core/auth.ts';
import { readJson, sendJson } from '../core/http.ts';
import { Lounge, openShiftOf, playOn, expectedCash } from '../lounge/domain.ts';

const page = readFileSync(new URL('./web/index.html', import.meta.url));
const COMMANDS = ['addUser', 'saveStation', 'openShift', 'start', 'order', 'end', 'voidPlay', 'closeShift'] as const;
const isLocal = (req: IncomingMessage) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');

export function createHub(store: EventStore) {
  const lounge = new Lounge(store);
  const sessions = new Sessions();

  function view(actor: string) {
    const s = lounge.state;
    const user = s.users.get(actor)!;
    const shift = openShiftOf(s);
    return {
      now: store.now(),
      me: { name: user.name, role: user.role },
      pending: store.pendingCount(),
      // The expected cash is hidden from cashiers so the drawer count stays honest.
      shift: shift && { cashier: shift.cashier, expected: user.role === 'owner' ? expectedCash(shift) : null },
      stations: [...s.stations.values()].map((st) => ({ ...st, play: playOn(s, st.id) ?? null })),
      recent: [...s.plays.values()]
        .filter((p) => p.total !== undefined)
        .sort((a, b) => b.endedAt! - a.endedAt!)
        .slice(0, 8)
        .map((p) => ({ id: p.id, station: s.stations.get(p.stationId)?.name, total: p.total, voided: !!p.voided })),
    };
  }

  return createServer(async (req, res) => {
    try {
      const path = new URL(req.url ?? '/', 'http://hub').pathname;
      if (req.method === 'GET' && path === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(page);
      }
      const actor = sessions.who(req.headers.authorization?.replace('Bearer ', ''));
      if (req.method === 'GET' && path === '/api/setup') return sendJson(res, 200, { needed: lounge.state.users.size === 0 });
      if (req.method === 'GET' && path === '/api/state') {
        return actor ? sendJson(res, 200, view(actor)) : sendJson(res, 401, { error: 'سجل دخول' });
      }
      // Requiring JSON blocks other websites from posting to the hub through the user's browser.
      if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json')) {
        return sendJson(res, 404, { error: 'not found' });
      }
      const body = await readJson(req, 10_000);
      if (path === '/api/setup') {
        if (lounge.state.users.size > 0 || !isLocal(req)) throw new Error('الإعداد الأول بيتم من الجهاز الرئيسي ومرة واحدة');
        lounge.addUser(null, body);
        return sendJson(res, 200, { ok: true });
      }
      if (path === '/api/login') {
        const name = String(body.name ?? '').trim();
        return sendJson(res, 200, { token: sessions.login(lounge.state.users.get(name), name, String(body.pin ?? '')) });
      }
      if (path === '/api/cmd') {
        if (!actor) return sendJson(res, 401, { error: 'سجل دخول' });
        if (!COMMANDS.includes(body.name)) throw new Error('أمر غير معروف');
        const result = (lounge as any)[body.name](actor, body.args ?? {});
        return sendJson(res, 200, { result: result ?? null });
      }
      sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      sendJson(res, 400, { error: (err as Error).message });
    }
  });
}
