// The main computer of a business. The same server can run on a local machine or online behind HTTPS.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { Sessions } from './auth.ts';
import { backup } from './backup.ts';
import { readJson, sendJson } from './http.ts';
import type { Business } from './business.ts';

// A request that came through a proxy is not from this machine, even if the proxy is.
const isLocal = (req: IncomingMessage) =>
  ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '') && !req.headers['x-forwarded-for'];

export function serve(app: Business & { publicData?: () => unknown }, uiUrl: URL, opts: { setupCode?: string; tls?: { key: Buffer; cert: Buffer }; sync?: boolean } = {}) {
  const sessions = new Sessions();
  const web = (name: string) => readFileSync(new URL(`./web/${name}`, import.meta.url));
  const shell: [string, Buffer] = ['text/html', web('shell.html')];
  const files: Record<string, [string, Buffer]> = {
    '/': shell,
    '/app.js': ['text/javascript', web('app.js')],
    '/app.css': ['text/css', web('app.css')],
    // Lets a phone add the screen to its home screen like an app.
    '/manifest.json': ['application/manifest+json', web('manifest.json')],
    '/icon.svg': ['image/svg+xml', web('icon.svg')],
    '/product.js': ['text/javascript', readFileSync(uiUrl)],
  };
  if (app.publicData) {
    files['/menu'] = ['text/html', web('menu.html')];
    files['/menu.js'] = ['text/javascript', web('menu.js')];
  }
  const allowed = (list: readonly string[], name: unknown): name is string => typeof name === 'string' && list.includes(name);

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const path = new URL(req.url ?? '/', 'http://hub').pathname;
      if (req.method === 'GET' && files[path]) {
        res.writeHead(200, { 'content-type': `${files[path][0]}; charset=utf-8`, 'x-content-type-options': 'nosniff' });
        return res.end(files[path][1]);
      }
      const token = req.headers.authorization?.replace('Bearer ', '');
      const actor = sessions.who(token);
      // A removed user loses access at once.
      const known = actor && app.users.has(actor) ? actor : undefined;
      if (req.method === 'GET' && path === '/api/setup') return sendJson(res, 200, { needed: app.users.size === 0, code: !!opts.setupCode });
      if (req.method === 'GET' && path === '/api/public' && app.publicData) return sendJson(res, 200, app.publicData());
      if (req.method === 'GET' && path === '/api/state') {
        return known ? sendJson(res, 200, { ...app.view(known), sync: !!opts.sync }) : sendJson(res, 401, { error: 'سجل دخول' });
      }
      if (req.method === 'GET' && path === '/api/backup') {
        if (!known || app.users.get(known)!.role !== 'owner') return sendJson(res, 401, { error: 'لصاحب المكان بس' });
        const file = backup(app.store, `${tmpdir()}/plusaxis-download-${process.pid}`, 'backup', 1);
        const data = readFileSync(file);
        rmSync(file);
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="plusaxis-backup.db"' });
        return res.end(data);
      }
      // Requiring JSON blocks other websites from posting to the hub through the user's browser.
      if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json')) {
        return sendJson(res, 404, { error: 'not found' });
      }
      const body = await readJson(req, known ? 600_000 : 10_000);
      if (path === '/api/setup') {
        const trusted = opts.setupCode ? body.code === opts.setupCode : isLocal(req);
        if (app.users.size > 0 || !trusted) throw new Error('الإعداد الأول بيتم من الجهاز الرئيسي ومرة واحدة');
        app.addUser(null, body);
        return sendJson(res, 200, { ok: true });
      }
      if (path === '/api/login') {
        const name = String(body.name ?? '').trim();
        return sendJson(res, 200, { token: sessions.login(app.users.get(name), name, String(body.pin ?? '')) });
      }
      if (path === '/api/logout') {
        sessions.logout(token);
        return sendJson(res, 200, {});
      }
      if (path === '/api/cmd' || path === '/api/query') {
        if (!known) return sendJson(res, 401, { error: 'سجل دخول' });
        if (!allowed(path === '/api/cmd' ? app.commands : app.queries, body.name)) throw new Error('أمر غير معروف');
        const result = (app as any)[body.name](known, body.args ?? {});
        return sendJson(res, 200, { result: result ?? null });
      }
      sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      sendJson(res, 400, { error: (err as Error).message });
    }
  };
  return opts.tls ? createSecureServer(opts.tls, handler) : createServer(handler);
}
