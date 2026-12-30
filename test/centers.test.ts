import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventStore } from '../src/core/events.ts';
import { Center, dayOf, monthsBetween } from '../src/centers/domain.ts';

function center() {
  const clock = { t: Date.UTC(2027, 0, 10, 12) };
  const store = new EventStore(':memory:', { siteId: 's1', deviceId: 'hub', now: () => clock.t });
  const app = new Center(store);
  app.addUser(null, { name: 'صاحب', pin: '1234', role: 'owner' });
  app.addUser('صاحب', { name: 'استقبال', pin: '5678', role: 'cashier' });
  const monthly = app.saveGroup('صاحب', { name: 'رياضة', teacher: 'أ. علي', billing: 'monthly', fee: 30000, teacherPercent: 70 });
  const single = app.saveGroup('صاحب', { name: 'فيزياء', teacher: 'أ. منى', billing: 'session', fee: 5000, teacherPercent: 60 });
  const s = app.addStudent('استقبال', { name: 'سارة', guardianPhone: '٠١٠١٢٣٤٥٦٧٨' });
  app.openShift('استقبال', { openingCash: 0 });
  return { clock, store, app, monthly, single, s };
}
const days = (n: number) => n * 86_400_000;

test('dates follow Cairo time', () => {
  assert.equal(dayOf(Date.UTC(2027, 0, 31, 23)), '2027-02-01');
  assert.equal(monthsBetween('2026-11', '2027-01'), 3);
});

test('a monthly fee is due every month until the student stops', () => {
  const { clock, app, monthly, s } = center();
  app.enroll('استقبال', { studentId: s.id, groupId: monthly });
  assert.equal(app.balance(s.id, monthly), 30000);
  app.pay('استقبال', { studentId: s.id, groupId: monthly, amount: 30000 });
  clock.t += days(31);
  assert.equal(app.balance(s.id, monthly), 30000);
  app.unenroll('صاحب', { studentId: s.id, groupId: monthly });
  clock.t += days(60);
  assert.equal(app.balance(s.id, monthly), 30000);
});

test('per-session fees follow attendance, once a day', () => {
  const { clock, app, single, s } = center();
  app.enroll('استقبال', { studentId: s.id, groupId: single });
  assert.equal(app.balance(s.id, single), 0);
  assert.deepEqual(app.attend('استقبال', { groupId: single, code: s.code }), { name: 'سارة', due: 5000 });
  assert.throws(() => app.attend('استقبال', { groupId: single, code: s.code }), /النهارده/);
  clock.t += days(7);
  app.attend('استقبال', { groupId: single, code: s.code });
  assert.equal(app.balance(s.id, single), 10000);
});

test('unknown cards and students from other groups are refused', () => {
  const { app, monthly, single, s } = center();
  app.enroll('استقبال', { studentId: s.id, groupId: monthly });
  assert.throws(() => app.attend('استقبال', { groupId: monthly, code: '0000' }), /مش متسجل/);
  assert.throws(() => app.attend('استقبال', { groupId: single, code: s.code }), /مش مسجل/);
});

test('discounts, voids and group setup are for the owner', () => {
  const { app, monthly, s } = center();
  assert.throws(() => app.enroll('استقبال', { studentId: s.id, groupId: monthly, fee: 100 }), /صاحب المكان/);
  app.enroll('صاحب', { studentId: s.id, groupId: monthly, fee: 20000 });
  const receipt = app.pay('استقبال', { studentId: s.id, groupId: monthly, amount: 20000 });
  assert.equal(app.report('صاحب', {})[0].teacherShare, 14000);
  assert.throws(() => app.report('استقبال', {}), /صاحب المكان/);
  assert.throws(() => app.voidPayment('استقبال', { paymentId: receipt, reason: 'x' }), /صاحب المكان/);
  app.voidPayment('صاحب', { paymentId: receipt, reason: 'غلط' });
  assert.equal(app.balance(s.id, monthly), 20000);
  assert.equal(app.report('صاحب', {})[0].collected, 0);
  assert.equal(app.closeShift('استقبال', { countedCash: 0 }), 0);
});

test('the roster prepares guardian messages, and everything survives a restart', () => {
  const { app, store, monthly, s } = center();
  app.enroll('استقبال', { studentId: s.id, groupId: monthly });
  const [row] = app.roster('استقبال', { groupId: monthly });
  assert.equal(row.present, false);
  assert.match(row.absenceLink!, /^https:\/\/wa\.me\/201012345678\?text=/);
  assert.ok(row.dueLink);
  assert.match(app.cards('استقبال', { groupId: monthly })[0].svg, /^<svg/);
  const again = new Center(store);
  assert.equal(again.balance(s.id, monthly), 30000);
  assert.throws(() => again.addStudent('استقبال', { name: 'x', guardianPhone: '01012345678', code: s.code }), /طالب تاني/);
  assert.throws(() => again.addStudent('استقبال', { name: 'x', guardianPhone: '123' }), /موبايل/);
});

test('the owner chooses how the first and last month are charged', () => {
  const { clock, app, monthly, s } = center(); // 10 January, 31 days
  app.saveSettings('صاحب', { firstMonth: 'prorated', lastMonth: 'prorated' });
  assert.equal(app.enroll('استقبال', { studentId: s.id, groupId: monthly }).firstFee, 21300); // 22 of 31 days
  clock.t += days(31); // 10 February
  assert.equal(app.balance(s.id, monthly), 51300);
  app.unenroll('صاحب', { studentId: s.id, groupId: monthly });
  assert.equal(app.balance(s.id, monthly), 21300 + 10800); // 10 of 28 days
  app.saveSettings('صاحب', { firstMonth: 'full', lastMonth: 'full' });
  assert.equal(app.balance(s.id, monthly), 32100, 'old dues do not change');
});

test('half and free after the cutoff day, and re-joining is not charged twice', () => {
  const { app, monthly, single, s } = center();
  app.saveSettings('صاحب', { firstMonth: 'half', cutoffDay: 5 });
  assert.equal(app.enroll('استقبال', { studentId: s.id, groupId: monthly }).firstFee, 15000);
  app.unenroll('صاحب', { studentId: s.id, groupId: monthly });
  app.saveSettings('صاحب', { firstMonth: 'full' });
  assert.equal(app.enroll('استقبال', { studentId: s.id, groupId: monthly }).firstFee, 15000);
  assert.equal(app.balance(s.id, monthly), 30000);
  app.saveSettings('صاحب', { firstMonth: 'free' });
  app.enroll('استقبال', { studentId: s.id, groupId: single });
  assert.equal(app.balance(s.id, single), 0);
});

test('cashier permissions, debt blocking and messages follow the settings', () => {
  const { app, store, monthly, s } = center();
  app.enroll('استقبال', { studentId: s.id, groupId: monthly });
  assert.throws(() => app.saveSettings('استقبال', { cashierCanStop: true }), /صاحب المكان/);
  assert.throws(() => app.saveSettings('صاحب', { cutoffDay: 40 }), /اليوم/);
  app.saveSettings('صاحب', { centerName: 'النور', debtBlocksEntry: true, cashierCanStop: true, dueMessage: '{center} {amount}' });
  assert.throws(() => app.attend('استقبال', { groupId: monthly, code: s.code }), /محتاج صاحب/);
  assert.ok(app.attend('صاحب', { groupId: monthly, code: s.code }));
  assert.ok(app.roster('استقبال', { groupId: monthly })[0].dueLink!.endsWith(encodeURIComponent('النور 300')));
  app.unenroll('استقبال', { studentId: s.id, groupId: monthly });
  assert.equal(new Center(store).settings.centerName, 'النور');
});

test('rows pasted from Excel are imported and bad ones reported', () => {
  const { app, monthly } = center();
  const result = app.importStudents('صاحب', { groupId: monthly, rows: [['منى', '1012345678'], ['', '01012345678'], ['علي', '123']] });
  assert.equal(result.added, 1);
  assert.equal(result.errors.length, 2);
  assert.throws(() => app.importStudents('استقبال', { rows: [] }), /صاحب المكان/);
});

test('a room cannot be booked twice at the same time', () => {
  const { app } = center();
  const group = { teacher: 'م', billing: 'monthly' as const, fee: 100, teacherPercent: 0, time: '16:00', room: 'أ' };
  app.saveGroup('صاحب', { ...group, name: 'أولى', days: [6, 1] });
  assert.throws(() => app.saveGroup('صاحب', { ...group, name: 'تانية', days: [1] }), /القاعة مشغولة/);
  app.saveGroup('صاحب', { ...group, name: 'تانية', days: [2] });
});
