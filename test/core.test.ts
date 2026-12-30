import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventStore } from '../src/core/events.ts';
import { backup } from '../src/core/backup.ts';
import { Sessions } from '../src/core/auth.ts';
import { Lounge } from '../src/lounge/domain.ts';

const open = (path: string) => new EventStore(path, { siteId: 's', deviceId: 'hub' });
function shop(path = ':memory:') {
  const app = new Lounge(open(path));
  app.addUser(null, { name: 'صاحب', pin: '1234', role: 'owner' });
  app.addUser('صاحب', { name: 'موظف', pin: '5678', role: 'cashier' });
  return app;
}

test('a backup opens as a working copy', () => {
  const dir = mkdtempSync(join(tmpdir(), 'px-'));
  const app = shop(join(dir, 'live.db'));
  const file = backup(app.store, join(dir, 'b'), 'lounge');
  assert.equal(new Lounge(open(file)).users.size, 2);
});

test('PINs can be reset, users removed, and expenses leave the drawer', () => {
  const app = shop();
  assert.throws(() => app.changePin('موظف', { name: 'صاحب', pin: '0000' }), /صاحب المكان/);
  app.changePin('صاحب', { name: 'موظف', pin: '9999' });
  new Sessions().login(app.users.get('موظف'), 'موظف', '9999');
  app.openShift('موظف', { openingCash: 1000 });
  app.expense('موظف', { amount: 300, reason: 'مية' });
  assert.equal(app.closeShift('موظف', { countedCash: 700 }), 0);
  assert.throws(() => app.removeUser('صاحب', { name: 'صاحب' }), /نفسك/);
  app.removeUser('صاحب', { name: 'موظف' });
  assert.equal(app.users.size, 1);
});

test('an idle login expires', () => {
  const app = shop();
  const sessions = new Sessions();
  const token = sessions.login(app.users.get('صاحب'), 'صاحب', '1234', 0);
  assert.equal(sessions.who(token, 3_600_000), 'صاحب');
  assert.equal(sessions.who(token, 20 * 3_600_000), undefined);
});

test('moving a customer keeps the time already played at the old price', () => {
  const clock = { t: 1_800_000_000_000 };
  const app = new Lounge(new EventStore(':memory:', { siteId: 's', deviceId: 'h', now: () => clock.t }));
  app.addUser(null, { name: 'م', pin: '1234', role: 'owner' });
  const a = app.saveStation('م', { name: 'أ', ratePerHour: 6000 });
  const b = app.saveStation('م', { name: 'ب', ratePerHour: 12000 });
  app.openShift('م', { openingCash: 0 });
  const play = app.start('م', { stationId: a });
  clock.t += 30 * 60_000;
  app.move('م', { playId: play, stationId: b });
  clock.t += 30 * 60_000;
  assert.equal(app.end('م', { playId: play }), 9000);
});
