import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventStore, ClockError } from '../src/core/events.ts';
import { Sessions } from '../src/core/auth.ts';
import { Lounge, timeCost, expectedCash, openShiftOf } from '../src/lounge/domain.ts';

function shop(path = ':memory:') {
  const clock = { t: Date.UTC(2027, 0, 1, 12) };
  const store = new EventStore(path, { siteId: 's1', deviceId: 'hub', now: () => clock.t });
  const lounge = new Lounge(store);
  lounge.addUser(null, { name: 'صاحب', pin: '1234', role: 'owner' });
  lounge.addUser('صاحب', { name: 'كاشير', pin: '5678', role: 'cashier' });
  const station = lounge.saveStation('صاحب', { name: 'PS5', ratePerHour: 6000 });
  return { clock, store, lounge, station };
}

test('every started minute is charged, rounded up to a piaster', () => {
  assert.equal(timeCost(6000, 0, 0), 0);
  assert.equal(timeCost(6000, 0, 1), 100);
  assert.equal(timeCost(6000, 0, 90 * 60_000), 9000);
  assert.equal(timeCost(1000, 0, 60_000), 17);
});

test('a full shift balances, including orders and a void', () => {
  const { clock, lounge, station } = shop();
  lounge.openShift('كاشير', { openingCash: 10000 });
  const play = lounge.start('كاشير', { stationId: station });
  lounge.order('كاشير', { playId: play, name: 'شاي', price: 1000, qty: 2 });
  clock.t += 30 * 60_000;
  assert.equal(lounge.end('كاشير', { playId: play }), 5000);
  assert.equal(expectedCash(openShiftOf(lounge.state)!), 15000);
  assert.throws(() => lounge.voidPlay('كاشير', { playId: play, reason: 'غلط' }), /صاحب المحل/);
  lounge.voidPlay('صاحب', { playId: play, reason: 'غلط' });
  assert.throws(() => lounge.voidPlay('صاحب', { playId: play, reason: 'تاني' }), /ملغية/);
  assert.equal(lounge.closeShift('كاشير', { countedCash: 9500 }), -500);
});

test('changing the price does not change a running session', () => {
  const { clock, lounge, station } = shop();
  lounge.openShift('كاشير', { openingCash: 0 });
  const play = lounge.start('كاشير', { stationId: station });
  lounge.saveStation('صاحب', { id: station, name: 'PS5', ratePerHour: 12000 });
  clock.t += 60 * 60_000;
  assert.equal(lounge.end('كاشير', { playId: play }), 6000);
});

test('guards: no shift, busy station, open sessions, bad amounts', () => {
  const { lounge, station } = shop();
  assert.throws(() => lounge.start('كاشير', { stationId: station }), /وردية/);
  lounge.openShift('كاشير', { openingCash: 0 });
  const play = lounge.start('كاشير', { stationId: station });
  assert.throws(() => lounge.start('كاشير', { stationId: station }), /شغال/);
  assert.throws(() => lounge.closeShift('كاشير', { countedCash: 0 }), /الأجهزة/);
  assert.throws(() => lounge.order('كاشير', { playId: play, name: 'x', price: -5, qty: 1 }), /السعر/);
  assert.throws(() => lounge.order('كاشير', { playId: play, name: 'x', price: 5.5, qty: 1 }), /السعر/);
  assert.throws(() => lounge.saveStation('كاشير', { name: 'x', ratePerHour: 1 }), /صاحب المحل/);
});

test('turning the clock back is refused', () => {
  const { clock, lounge, station } = shop();
  lounge.openShift('كاشير', { openingCash: 0 });
  lounge.start('كاشير', { stationId: station });
  clock.t -= 60 * 60_000;
  const play = [...lounge.state.plays.keys()][0];
  assert.throws(() => lounge.end('كاشير', { playId: play }), ClockError);
});

test('data survives a restart', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'px-')), 'hub.db');
  const { lounge, station, store } = shop(path);
  lounge.openShift('كاشير', { openingCash: 700 });
  lounge.start('كاشير', { stationId: station });
  store.db.close();
  const again = new Lounge(new EventStore(path, { siteId: 's1', deviceId: 'hub' }));
  assert.equal(openShiftOf(again.state)!.openingCash, 700);
  assert.equal(again.state.plays.size, 1);
});

test('five wrong PINs lock the name for a minute', () => {
  const { lounge } = shop();
  const sessions = new Sessions();
  const user = lounge.state.users.get('كاشير');
  for (let i = 0; i < 5; i++) assert.throws(() => sessions.login(user, 'كاشير', '0000', 0), /غلط/);
  assert.throws(() => sessions.login(user, 'كاشير', '5678', 1000), /دقيقة/);
  assert.ok(sessions.login(user, 'كاشير', '5678', 61_000));
});
