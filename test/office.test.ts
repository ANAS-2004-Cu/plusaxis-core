import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventStore } from '../src/core/events.ts';
import { Clinic } from '../src/clinic/domain.ts';
import { Contracting } from '../src/contracting/domain.ts';

const make = () => {
  const clock = { t: Date.UTC(2027, 0, 10, 12) };
  return { clock, store: new EventStore(':memory:', { siteId: 's', deviceId: 'h', now: () => clock.t }) };
};

test('clinic: queue, fee before entry, private records and free follow-up', () => {
  const { clock, store } = make();
  const app = new Clinic(store);
  app.addUser(null, { name: 'دكتور', pin: '1234', role: 'owner' });
  app.addUser('دكتور', { name: 'استقبال', pin: '5678', role: 'cashier' });
  const doctorId = app.saveDoctor('دكتور', { name: 'د. سامي', fee: 30000, followupFee: 0, user: 'دكتور' });
  const patientId = app.savePatient('استقبال', { name: 'منى', phone: '01012345678' });
  app.openShift('استقبال', { openingCash: 0 });
  const id = app.book('استقبال', { patientId, doctorId, walkIn: true });
  assert.equal(app.appts.get(id)!.queue, 1);
  assert.throws(() => app.setStatus('استقبال', { id, status: 'in' }), /ادفع/);
  assert.equal(app.pay('استقبال', { id }), 30000);
  app.setStatus('استقبال', { id, status: 'in' });
  assert.throws(() => app.saveVisit('استقبال', { apptId: id, diagnosis: 'x' }), /الدكتور/);
  app.saveVisit('دكتور', { apptId: id, diagnosis: 'برد', drugs: [{ name: 'بانادول', dose: 'قرص كل 8 ساعات' }] });
  assert.throws(() => app.patientFile('استقبال', { patientId }), /للدكتور/);
  assert.ok(!JSON.stringify(app.view('استقبال')).includes('برد'));
  assert.ok(!JSON.stringify(app.publicData()).includes('منى'));
  clock.t += 7 * 86_400_000;
  const again = app.book('استقبال', { patientId, doctorId });
  assert.deepEqual([app.appts.get(again)!.followup, app.appts.get(again)!.fee], [true, 0]);
  assert.throws(() => app.setStatus('استقبال', { id, status: 'cancelled' }), /خلص/);
  assert.equal(new Clinic(store).visits.size, 1);
});

test('contracting: extracts bill only new work and take retention and advance back', () => {
  const { store } = make();
  const app = new Contracting(store);
  app.addUser(null, { name: 'مدير', pin: '1234', role: 'owner' });
  app.addUser('مدير', { name: 'مهندس', pin: '5678', role: 'cashier' });
  const projectId = app.saveProject('مدير', { name: 'فيلا', client: 'أحمد', retentionPercent: 5, advance: 100_000, advancePercent: 10 });
  app.importBoq('مدير', { projectId, rows: [['1', 'خرسانة', 'م3', '100', '5000']] });
  const itemId = app.project('مدير', { id: projectId }).items[0].id;
  const first = app.saveExtract('مهندس', { projectId, done: [{ itemId, total: 40_000 }] });
  assert.throws(() => app.approveExtract('مهندس', { id: first }), /صاحب المكان/);
  app.approveExtract('مدير', { id: first });
  const x = app.extract('مدير', { id: first });
  assert.deepEqual([x.gross, x.retention, x.advanceBack, x.net], [20_000_000, 1_000_000, 100_000, 18_900_000]);
  assert.throws(() => app.saveExtract('مهندس', { projectId, done: [{ itemId, total: 30_000 }] }), /أقل/);
  assert.throws(() => app.saveExtract('مهندس', { projectId, done: [{ itemId, total: 101_000 }] }), /المقايسة/);
  const second = app.saveExtract('مهندس', { projectId, done: [{ itemId, total: 60_000 }] });
  app.approveExtract('مدير', { id: second });
  assert.deepEqual([app.extract('مدير', { id: second }).gross, app.extract('مدير', { id: second }).advanceBack], [10_000_000, 0]);
  app.addEntry('مهندس', { projectId, kind: 'cost', category: 'خامات', amount: 12_000_000 });
  app.addEntry('مدير', { projectId, kind: 'payment', amount: 18_900_000 });
  const t = app.project('مدير', { id: projectId }).totals!;
  assert.deepEqual([t.percent, t.profit, t.receivable], [60, 18_000_000, 9_500_000]);
  assert.throws(() => app.dropExtract('مدير', { id: first }), /آخر/);
  assert.equal(app.project('مهندس', { id: projectId }).totals, null);
  assert.throws(() => app.extract('مهندس', { id: first }), /الأسعار/);
});
