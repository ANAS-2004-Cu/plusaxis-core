// The main computer of a shop: serves the screen to every device on the local network.
import { createServer, type IncomingMessage } from 'node:http';
import { readFileSync } from 'node:fs';
import { Sessions } from './auth.ts';
import { readJson, sendJson } from './http.ts';
import type { Business } from './business.ts';

const isLocal = (req: IncomingMessage) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');

export function serve(app: Business, pageUrl: URL) {
  const sessions = new Sessions();
  const files: Record<string, [string, Buffer]> = {
    '/': ['text/html', readFileSync(pageUrl)],
    '/app.js': ['text/javascript', readFileSync(new URL('./web/app.js', import.meta.url))],
    '/app.css': ['text/css', readFileSync(new URL('./web/app.css', import.meta.url))],
  };
  const allowed = (list: readonly string[], name: unknown): name is string => typeof name === 'string' && list.includes(name);

  return createServer(async (req, res) => {
    try {
      const path = new URL(req.url ?? '/', 'http://hub').pathname;
      if (req.method === 'GET' && files[path]) {
        res.writeHead(200, { 'content-type': `${files[path][0]}; charset=utf-8` });
        return res.end(files[path][1]);
      }
      const actor = sessions.who(req.headers.authorization?.replace('Bearer ', ''));
      if (req.method === 'GET' && path === '/api/setup') return sendJson(res, 200, { needed: app.users.size === 0 });
      if (req.method === 'GET' && path === '/api/state') {
        return actor ? sendJson(res, 200, app.view(actor)) : sendJson(res, 401, { error: 'سجل دخول' });
      }
      // Requiring JSON blocks other websites from posting to the hub through the user's browser.
      if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json')) {
        return sendJson(res, 404, { error: 'not found' });
      }
      const body = await readJson(req, 10_000);
      if (path === '/api/setup') {
        if (app.users.size > 0 || !isLocal(req)) throw new Error('الإعداد الأول بيتم من الجهاز الرئيسي ومرة واحدة');
        app.addUser(null, body);
        return sendJson(res, 200, { ok: true });
      }
      if (path === '/api/login') {
        const name = String(body.name ?? '').trim();
        return sendJson(res, 200, { token: sessions.login(app.users.get(name), name, String(body.pin ?? '')) });
      }
      if (path === '/api/cmd' || path === '/api/query') {
        if (!actor) return sendJson(res, 401, { error: 'سجل دخول' });
        if (!allowed(path === '/api/cmd' ? app.commands : app.queries, body.name)) throw new Error('أمر غير معروف');
        const result = (app as any)[body.name](actor, body.args ?? {});
        return sendJson(res, 200, { result: result ?? null });
      }
      sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      sendJson(res, 400, { error: (err as Error).message });
    }
  });
}
