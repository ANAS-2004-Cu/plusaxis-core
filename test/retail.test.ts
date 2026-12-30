import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventStore } from '../src/core/events.ts';
import { Warehouse } from '../src/inventory/domain.ts';
import { Pharmacy } from '../src/pharmacy/domain.ts';
import { Restaurant } from '../src/restaurant/domain.ts';
import type { Retail } from '../src/core/retail.ts';

function setup<T extends Retail>(Kind: new (s: EventStore) => T) {
  const clock = { t: Date.UTC(2027, 0, 10, 12) };
  const store = new EventStore(':memory:', { siteId: 's', deviceId: 'h', now: () => clock.t });
  const app = new Kind(store);
  app.addUser(null, { name: 'م', pin: '1234', role: 'owner' });
  app.addUser('م', { name: 'ك', pin: '5678', role: 'cashier' });
  app.openShift('ك', { openingCash: 10000 });
  return { app, store, clock };
}
const drawer = (app: Retail) => { const s = app.openShiftNow()!; return s.openingCash + s.sales - s.refunds; };

test('oldest expiry sells first, stock cannot go below zero, returns restore it', () => {
  const { app, store } = setup(Warehouse);
  const item = app.saveItem('م', { name: 'لبن', barcode: '622', price: 1500 });
  app.receive('ك', { itemId: item, qty: 5, cost: 1000, expiry: '2027-06-01' });
  app.receive('ك', { itemId: item, qty: 5, cost: 1100, expiry: '2027-03-01', paid: true });
  assert.equal(drawer(app), 4500);
  const sale = app.sell('ك', { lines: [{ itemId: item, qty: 4 }, { itemId: item, qty: 3 }] });
  assert.equal(sale.total, 10500);
  assert.equal(app.sales.get(sale.id)!.cost, 5 * 1100 + 2 * 1000);
  assert.equal(app.quantity(item), 3);
  assert.throws(() => app.sell('ك', { lines: [{ itemId: item, qty: 4 }] }), /مش كفاية/);
  app.returnSale('م', { saleId: sale.id });
  assert.equal(app.quantity(item), 10);
  assert.equal(drawer(app), 4500);
  assert.equal(new Warehouse(store).quantity(item), 10);
});

test('credit, discount limits, counting and reports', () => {
  const { app } = setup(Warehouse);
  const item = app.saveItem('م', { name: 'صنف', price: 1000, min: 2 });
  app.receive('ك', { itemId: item, qty: 10, cost: 600 });
  assert.throws(() => app.sell('ك', { lines: [{ itemId: item, qty: 1 }], discount: 100 }), /صاحب المحل/);
  assert.throws(() => app.sell('ك', { lines: [{ itemId: item, qty: 1 }], credit: true }), /اسم العميل/);
  app.sell('ك', { lines: [{ itemId: item, qty: 2 }], credit: true, customer: 'أحمد' });
  assert.equal(drawer(app), 10000);
  assert.throws(() => app.collect('ك', { customer: 'أحمد', amount: 3000 }), /أكبر/);
  app.collect('ك', { customer: 'أحمد', amount: 2000 });
  assert.equal(drawer(app), 12000);
  assert.equal(app.recount('م', { itemId: item, counted: 1 }), -7);
  assert.equal(app.alerts('ك').low.length, 1);
  assert.deepEqual([app.report('م', {}).total, app.report('م', {}).profit], [2000, 800]);
});

test('pharmacy: expiry is required, expired stock is not sold, substitutes share an ingredient', () => {
  const { app, clock } = setup(Pharmacy);
  const a = app.saveItem('م', { name: 'أ', price: 2000, ingredient: 'Paracetamol' });
  const b = app.saveItem('م', { name: 'ب', price: 1000, ingredient: 'paracetamol' });
  assert.throws(() => app.receive('ك', { itemId: a, qty: 1, cost: 1 }), /صلاحية/);
  app.receive('ك', { itemId: a, qty: 3, cost: 1000, expiry: '2027-02-01' });
  assert.equal(app.substitutes('ك', { itemId: a })[0].id, b);
  assert.equal(app.alerts('ك').expiring.length, 1);
  clock.t += 40 * 86_400_000;
  assert.throws(() => app.sell('ك', { lines: [{ itemId: a, qty: 1 }] }), /الصالح/);
  app.issue('ك', { itemId: a, qty: 3, why: 'منتهي' });
  assert.equal(app.quantity(a), 0);
});

test('restaurant: recipe leaves stock when the order is paid, table service is added', () => {
  const { app } = setup(Restaurant);
  const bread = app.saveItem('م', { name: 'عيش', price: 0 });
  const dish = app.saveDish('م', { name: 'ساندوتش', price: 5000, recipe: [{ itemId: bread, qty: 2 }] });
  app.saveSettings('م', { servicePercent: 10 });
  assert.equal(app.placeOrder('ك', { table: '3', lines: [{ dishId: dish, qty: 2 }] }), 1);
  const order = [...app.orders.values()][0];
  app.setStatus('ك', { id: order.id, status: 'ready' });
  assert.throws(() => app.setStatus('ك', { id: order.id, status: 'cancelled' }), /صاحب المكان/);
  assert.equal(app.payOrder('ك', { id: order.id }).total, 11000);
  assert.equal(app.quantity(bread), -4);
  assert.throws(() => app.payOrder('ك', { id: order.id }), /مقفول/);
  assert.throws(() => app.sell('ك', { lines: [{ itemId: 'service:-500', qty: 1 }] }), /المنيو/);
  assert.ok(!(app.commands as readonly string[]).includes('sell'));
  app.receive('ك', { itemId: bread, qty: 10, cost: 100 });
  assert.equal(app.quantity(bread), 6);
  assert.deepEqual(app.publicData().dishes, [{ name: 'ساندوتش', section: 'عام', price: 5000 }]);
});
