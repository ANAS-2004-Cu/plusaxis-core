import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { EventStore } from '../src/core/events.ts';
import { pushPending } from '../src/core/sync.ts';
import { createCloud } from '../src/cloud/server.ts';
import { createHub } from '../src/hub/server.ts';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { restore } from '../src/hub/restore.ts';
import { Lounge } from '../src/lounge/domain.ts';

const listen = (server: Server) =>
  new Promise<string>((ok) => server.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${(server.address() as any).port}`)));
const store = (siteId: string) => new EventStore(':memory:', { siteId, deviceId: 'hub' });

test('offline work is kept, then synced once', async (t) => {
  const shop = store('s1');
  shop.append('note', { a: 1 }, 'x');
  shop.append('note', { a: 2 }, 'x');
  await assert.rejects(pushPending(shop, 'http://127.0.0.1:1', 'secret'));
  assert.equal(shop.pendingCount(), 2);

  const cloudStore = store('cloud');
  const cloud = createCloud(cloudStore, new Map([['secret', 's1'], ['other', 's2']]));
  t.after(() => cloud.close());
  const url = await listen(cloud);

  await assert.rejects(pushPending(shop, url, 'wrong'), /401/);
  await assert.rejects(pushPending(shop, url, 'other'), /400/); // another shop's token
  assert.equal(await pushPending(shop, url, 'secret'), 2);
  assert.equal(shop.pendingCount(), 0);
  cloudStore.ingest(shop.all()); // a resend must not duplicate
  assert.equal(cloudStore.all().length, 2);
});

test('the hub requires login and rejects non-JSON posts', async (t) => {
  const hub = createHub(store('s1'));
  t.after(() => hub.close());
  const url = await listen(hub);
  const post = (path: string, body: unknown, headers = {}) =>
    fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

  assert.equal((await fetch(url + '/api/state')).status, 401);
  assert.equal((await post('/api/setup', { name: 'a', pin: '1234' }, { 'content-type': 'text/plain' })).status, 404);
  assert.equal((await post('/api/setup', { name: 'a', pin: '1234' })).status, 200);
  assert.equal((await post('/api/setup', { name: 'b', pin: '1234' })).status, 400);
  const { token } = (await (await post('/api/login', { name: 'a', pin: '1234' })).json()) as any;
  const auth = { authorization: `Bearer ${token}` };
  assert.equal((await post('/api/cmd', { name: 'openShift', args: { openingCash: 0 } }, auth)).status, 200);
  assert.equal((await post('/api/cmd', { name: 'emit', args: {} }, auth)).status, 400);
  const state = (await (await fetch(url + '/api/state', { headers: auth })).json()) as any;
  assert.equal(state.shift.cashier, 'a');
  assert.ok(!JSON.stringify(state).includes('pinHash'));
});

test('a new machine is rebuilt from the cloud, and the owner sees a summary', async () => {
  const shop = new EventStore(':memory:', { siteId: 'shop', deviceId: 'hub' });
  const app = new Lounge(shop);
  app.addUser(null, { name: 'صاحب', pin: '1234', role: 'owner' });
  const cloud = createCloud(new EventStore(':memory:', { siteId: 'cloud', deviceId: 'cloud' }), new Map([['token-1234567890ab', 'shop']]), new Map([['shop', 'lounge']]));
  cloud.listen(0);
  await once(cloud, 'listening');
  const url = `http://127.0.0.1:${(cloud.address() as AddressInfo).port}`;
  try {
    await pushPending(shop, url, 'token-1234567890ab');
    const fresh = new EventStore(':memory:', { siteId: 'shop', deviceId: 'hub' });
    assert.equal(await restore(fresh, url, 'token-1234567890ab'), 1);
    assert.equal(new Lounge(fresh).users.size, 1);
    await assert.rejects(restore(fresh, url, 'token-1234567890ab'), /فاضية/);
    const res = await fetch(url + '/summary', { headers: { authorization: 'Bearer token-1234567890ab' } });
    assert.equal(((await res.json()) as any).rows.length, 2);
    assert.equal((await fetch(url + '/summary')).status, 401);
  } finally {
    cloud.close();
    cloud.closeAllConnections();
  }
});
