// Tutoring centers and academies: groups, students, attendance and fees. Money is in piasters.
import { randomUUID, randomInt } from 'node:crypto';
import qrcode from 'qrcode-generator';
import type { Event, EventStore } from '../core/events.ts';
import { Business, money, text } from '../core/business.ts';
import type { Role } from '../core/auth.ts';
import { DEFAULTS, checkSettings, fill, firstMonthFee, lastMonthFee, type Settings } from './settings.ts';

export type Billing = 'monthly' | 'session';
export type Group = {
  id: string; name: string; teacher: string; billing: Billing; fee: number; teacherPercent: number;
  /** 0 is Sunday. */
  days: number[];
  time: string;
  room: string;
};
export type Student = { id: string; code: string; name: string; phone: string; guardianPhone: string };
export type Enrollment = {
  studentId: string;
  groupId: string;
  fee: number;
  from: string;
  fromDay: number;
  to?: string;
  /** Fixed when recorded, so changing the settings never rewrites what was already due. */
  firstFee: number;
  lastFee?: number;
};
export type Attendance = { studentId: string; groupId: string; day: string; fee: number };
export type Payment = { id: string; studentId: string; groupId: string; amount: number; at: number; voided?: boolean };

const cairo = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' });
export const dayOf = (at: number) => cairo.format(at); // YYYY-MM-DD
export const monthOf = (at: number) => dayOf(at).slice(0, 7);

export function monthsBetween(from: string, to: string): number {
  const [fy, fm] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  return Math.max(0, (ty - fy) * 12 + (tm - fm) + 1);
}

/** Card readers type through the keyboard, which may be switched to Arabic digits. */
export const latinDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).trim();

export function egyptPhone(value: unknown, label: string, required: boolean): string {
  const phone = latinDigits(String(value ?? '')).replace(/[\s-]/g, '');
  if (!phone && !required) return '';
  if (!/^01\d{9}$/.test(phone)) throw new Error(`${label}: رقم موبايل مصري من 11 رقم`);
  return phone;
}

/** Opens WhatsApp with the message ready; the user presses send. No API account needed. */
export const whatsappLink = (phone: string, message: string) => `https://wa.me/2${phone}?text=${encodeURIComponent(message)}`;

export class Center extends Business {
  groups = new Map<string, Group>();
  students = new Map<string, Student>();
  enrollments: Enrollment[] = [];
  attendance: Attendance[] = [];
  payments = new Map<string, Payment>();
  settings: Settings = DEFAULTS;
  commands = [...this.coreCommands, 'importStudents', 'saveGroup', 'addStudent', 'enroll', 'unenroll', 'attend', 'pay', 'voidPayment', 'editStudent', 'saveSettings'] as const;
  queries = ['roster', 'findStudents', 'report', 'cards'] as const;

  constructor(store: EventStore) {
    super(store);
    this.load();
  }

  protected applyOwn(e: Event) {
    const p = e.payload as any;
    switch (e.type) {
      case 'settings.saved':
        this.settings = { ...DEFAULTS, ...p };
        break;
      case 'student.edited':
        Object.assign(this.students.get(p.id)!, p);
        break;
      case 'group.saved':
        this.groups.set(p.id, { days: [], time: '', room: '', ...p });
        break;
      case 'student.added':
        this.students.set(p.id, p);
        break;
      case 'student.enrolled':
        this.enrollments.push({ studentId: p.studentId, groupId: p.groupId, fee: p.fee, firstFee: p.firstFee ?? p.fee, from: monthOf(e.at), fromDay: Number(dayOf(e.at).slice(8)) });
        break;
      case 'student.unenrolled':
        Object.assign(this.activeEnrollment(p.studentId, p.groupId)!, { to: monthOf(e.at), lastFee: p.lastFee });
        break;
      case 'student.attended':
        this.attendance.push({ studentId: p.studentId, groupId: p.groupId, day: p.day, fee: p.fee });
        break;
      case 'fee.paid':
        this.payments.set(p.id, { id: p.id, studentId: p.studentId, groupId: p.groupId, amount: p.amount, at: e.at });
        this.shift(p.shiftId).sales += p.amount;
        break;
      case 'fee.voided': {
        const payment = this.payments.get(p.paymentId)!;
        payment.voided = true;
        this.shift(p.shiftId).refunds += payment.amount;
        break;
      }
    }
  }

  /** The owner can always; a cashier only if the owner switched it on. */
  private permit(actor: string, setting: 'cashierCanDiscount' | 'cashierCanStop' | 'cashierCanVoid' | 'cashierCanEditStudents') {
    this.need(actor, this.settings[setting] ? undefined : 'owner');
  }

  protected seesCash(role: Role) {
    return role === 'owner' || this.settings.cashierSeesCash;
  }

  saveSettings(actor: string, args: Record<string, unknown>) {
    this.need(actor, 'owner');
    this.emit('settings.saved', checkSettings(args, this.settings), actor);
  }

  editStudent(actor: string, args: { id: string; name: string; phone?: string; guardianPhone: string; code: string }) {
    this.permit(actor, 'cashierCanEditStudents');
    const student = this.student(args.id);
    const code = latinDigits(String(args.code ?? ''));
    if (!/^\d{4,20}$/.test(code)) throw new Error('كود الكارت أرقام فقط (4 على الأقل)');
    if ([...this.students.values()].some((s) => s.code === code && s.id !== student.id)) throw new Error('الكود ده مع طالب تاني');
    this.emit('student.edited', { id: student.id, code, name: text(args.name, 'اسم الطالب'), phone: egyptPhone(args.phone, 'موبايل الطالب', false), guardianPhone: egyptPhone(args.guardianPhone, 'موبايل ولي الأمر', true) }, actor);
  }

  private activeEnrollment(studentId: string, groupId: string) {
    return this.enrollments.find((x) => x.studentId === studentId && x.groupId === groupId && !x.to);
  }
  private group(id: string): Group {
    const group = this.groups.get(id);
    if (!group) throw new Error('المجموعة مش موجودة');
    return group;
  }
  private student(id: string): Student {
    const student = this.students.get(id);
    if (!student) throw new Error('الطالب مش موجود');
    return student;
  }

  saveGroup(actor: string, args: { id?: string; name: string; teacher: string; billing: Billing; fee: number; teacherPercent: number; days?: number[]; time?: string; room?: string }) {
    this.need(actor, 'owner');
    if (args.id) this.group(args.id);
    if (args.billing !== 'monthly' && args.billing !== 'session') throw new Error('نظام الدفع غير صحيح');
    const teacherPercent = money(args.teacherPercent, 'نسبة المدرس');
    if (teacherPercent > 100) throw new Error('نسبة المدرس من 0 إلى 100');
    const id = args.id ?? randomUUID();
    const days = [...new Set(args.days ?? [])].sort();
    if (!days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) throw new Error('أيام غير صحيحة');
    const time = String(args.time ?? '');
    if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('الميعاد غير صحيح');
    const room = String(args.room ?? '').trim().slice(0, 40);
    // Two groups cannot sit in the same room at the same day and time.
    const clash = [...this.groups.values()].find((g) => g.id !== id && room && time && g.room === room && g.time === time && g.days.some((d) => days.includes(d)));
    if (clash) throw new Error(`القاعة مشغولة في الميعاد ده بمجموعة ${clash.name}`);
    this.emit('group.saved', { id, name: text(args.name, 'اسم المجموعة'), teacher: text(args.teacher, 'اسم المدرس'), billing: args.billing, fee: money(args.fee, 'السعر'), teacherPercent, days, time, room }, actor);
    return id;
  }

  addStudent(actor: string, args: { name: string; phone?: string; guardianPhone: string; code?: string }) {
    this.need(actor);
    const taken = new Set([...this.students.values()].map((s) => s.code));
    let code = latinDigits(String(args.code ?? ''));
    if (code && !/^\d{4,20}$/.test(code)) throw new Error('كود الكارت أرقام فقط (4 على الأقل)');
    if (taken.has(code)) throw new Error('الكود ده مع طالب تاني');
    while (!code || taken.has(code)) code = String(randomInt(10_000_000, 100_000_000));
    const id = randomUUID();
    this.emit('student.added', { id, code, name: text(args.name, 'اسم الطالب'), phone: egyptPhone(args.phone, 'موبايل الطالب', false), guardianPhone: egyptPhone(args.guardianPhone, 'موبايل ولي الأمر', true) }, actor);
    return { id, code };
  }

  /** Rows copied from Excel: name, guardian phone, student phone, card code. Bad rows are reported, not guessed. */
  importStudents(actor: string, args: { rows: string[][]; groupId?: string }) {
    this.need(actor, 'owner');
    if (!Array.isArray(args.rows) || args.rows.length > 2000) throw new Error('الصق لحد 2000 صف في المرة');
    if (args.groupId) this.group(args.groupId);
    let added = 0;
    const errors: string[] = [];
    args.rows.forEach((row, i) => {
      const [name, guardianPhone, phone, code] = row.map((c) => String(c ?? '').trim());
      try {
        // Excel drops the leading zero of phone numbers.
        const zero = (v = '') => (/^1\d{9}$/.test(latinDigits(v)) ? '0' + latinDigits(v) : v);
        const student = this.addStudent(actor, { name, guardianPhone: zero(guardianPhone), phone: zero(phone), code });
        if (args.groupId) this.enroll(actor, { studentId: student.id, groupId: args.groupId });
        added += 1;
      } catch (err) {
        errors.push(`صف ${i + 1}: ${(err as Error).message}`);
      }
    });
    return { added, errors };
  }

  /** The price is fixed per student at enrollment; only the owner can give a different one. */
  enroll(actor: string, args: { studentId: string; groupId: string; fee?: number }) {
    this.need(actor);
    const group = this.group(args.groupId);
    this.student(args.studentId);
    if (this.activeEnrollment(args.studentId, group.id)) throw new Error('الطالب مسجل في المجموعة بالفعل');
    let fee = group.fee;
    if (args.fee !== undefined && args.fee !== group.fee) {
      this.permit(actor, 'cashierCanDiscount');
      fee = money(args.fee, 'السعر');
    }
    let firstFee = group.billing === 'monthly' ? firstMonthFee(this.settings, fee, dayOf(this.store.now())) : 0;
    // Coming back in the same month must not charge that month twice.
    const month = monthOf(this.store.now());
    const already = this.enrollments
      .filter((e) => e.studentId === args.studentId && e.groupId === group.id && e.to === month)
      .reduce((sum, e) => sum + this.monthCharge(e, month), 0);
    firstFee = Math.max(0, firstFee - already);
    this.emit('student.enrolled', { studentId: args.studentId, groupId: group.id, fee, firstFee }, actor);
    return { firstFee, monthly: group.billing === 'monthly' };
  }

  unenroll(actor: string, args: { studentId: string; groupId: string }) {
    this.permit(actor, 'cashierCanStop');
    const enrollment = this.activeEnrollment(args.studentId, args.groupId);
    if (!enrollment) throw new Error('الطالب مش مسجل في المجموعة');
    const day = dayOf(this.store.now());
    const month = day.slice(0, 7);
    const joinedDay = enrollment.from === month ? enrollment.fromDay : 1;
    const lastFee = lastMonthFee(this.settings, enrollment.fee, this.monthCharge(enrollment, month), joinedDay, day);
    this.emit('student.unenrolled', { studentId: args.studentId, groupId: args.groupId, lastFee }, actor);
  }

  private monthCharge(e: Enrollment, month: string): number {
    if (month === e.to && e.lastFee !== undefined) return e.lastFee;
    return month === e.from ? e.firstFee : e.fee;
  }

  private monthlyTotal(e: Enrollment, now: string): number {
    const until = e.to ?? now;
    const count = monthsBetween(e.from, until);
    if (count === 0) return 0;
    if (count === 1) return this.monthCharge(e, e.from);
    return this.monthCharge(e, e.from) + e.fee * (count - 2) + this.monthCharge(e, until);
  }

  /** What the student still owes for a group; negative means paid in advance. */
  balance(studentId: string, groupId: string): number {
    const month = monthOf(this.store.now());
    const group = this.group(groupId);
    const mine = <T extends { studentId: string; groupId: string }>(x: T) => x.studentId === studentId && x.groupId === groupId;
    const charged =
      group.billing === 'monthly'
        ? this.enrollments.filter(mine).reduce((sum, e) => sum + this.monthlyTotal(e, month), 0)
        : this.attendance.filter(mine).reduce((sum, a) => sum + a.fee, 0);
    const paid = [...this.payments.values()].filter((p) => mine(p) && !p.voided).reduce((sum, p) => sum + p.amount, 0);
    return charged - paid;
  }

  attend(actor: string, args: { groupId: string; code: string }) {
    this.need(actor);
    const group = this.group(args.groupId);
    const code = latinDigits(String(args.code ?? ''));
    const student = [...this.students.values()].find((s) => s.code === code);
    if (!student) throw new Error('الكارت ده مش متسجل');
    const enrollment = this.activeEnrollment(student.id, group.id);
    if (!enrollment) throw new Error(`${student.name} مش مسجل في المجموعة دي`);
    const day = dayOf(this.store.now());
    if (this.attendance.some((a) => a.studentId === student.id && a.groupId === group.id && a.day === day)) {
      throw new Error(`${student.name} متسجل حضوره النهارده`);
    }
    const owed = this.balance(student.id, group.id);
    // The owner can still let the student in.
    if (this.settings.debtBlocksEntry && owed > this.settings.debtLimit && this.users.get(actor)!.role !== 'owner') {
      throw new Error(`${student.name} عليه ${owed / 100} جنيه. الدخول محتاج صاحب السنتر.`);
    }
    this.emit('student.attended', { studentId: student.id, groupId: group.id, day, fee: group.billing === 'session' ? enrollment.fee : 0 }, actor);
    return { name: student.name, due: this.balance(student.id, group.id) };
  }

  pay(actor: string, args: { studentId: string; groupId: string; amount: number }) {
    this.need(actor);
    const shift = this.activeShift();
    this.student(args.studentId);
    this.group(args.groupId);
    if (!this.enrollments.some((e) => e.studentId === args.studentId && e.groupId === args.groupId)) throw new Error('الطالب مش مسجل في المجموعة');
    const amount = money(args.amount, 'المبلغ');
    if (amount === 0) throw new Error('المبلغ غير صحيح');
    const id = randomUUID();
    this.emit('fee.paid', { id, shiftId: shift.id, studentId: args.studentId, groupId: args.groupId, amount }, actor);
    return id;
  }

  voidPayment(actor: string, args: { paymentId: string; reason: string }) {
    this.permit(actor, 'cashierCanVoid');
    const shift = this.activeShift();
    const payment = this.payments.get(args.paymentId);
    if (!payment) throw new Error('الإيصال مش موجود');
    if (payment.voided) throw new Error('الإيصال ملغي بالفعل');
    this.emit('fee.voided', { paymentId: payment.id, shiftId: shift.id, reason: text(args.reason, 'السبب') }, actor);
  }

  /** Today's sheet for a group: who came, who did not, and a ready message for each guardian. */
  roster(actor: string, args: { groupId: string }) {
    this.need(actor);
    const group = this.group(args.groupId);
    const day = dayOf(this.store.now());
    const present = new Set(this.attendance.filter((a) => a.groupId === group.id && a.day === day).map((a) => a.studentId));
    return this.enrollments
      .filter((e) => e.groupId === group.id && !e.to)
      .map((e) => {
        const s = this.student(e.studentId);
        const came = present.has(s.id);
        const due = this.balance(s.id, group.id);
        const values = { center: this.settings.centerName, student: s.name, group: group.name, date: day, amount: String(due / 100) };
        const absence = fill(this.settings.absenceMessage, values);
        const reminder = fill(this.settings.dueMessage, values);
        return {
          studentId: s.id, name: s.name, present: came, due,
          absenceLink: came ? null : whatsappLink(s.guardianPhone, absence),
          dueLink: due > 0 ? whatsappLink(s.guardianPhone, reminder) : null,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }

  findStudents(actor: string, args: { q?: string }) {
    this.need(actor);
    const q = latinDigits(String(args.q ?? ''));
    return [...this.students.values()]
      .filter((s) => !q || s.name.includes(q) || s.code === q || s.guardianPhone === q)
      .slice(-30)
      .reverse()
      .map((s) => ({
        ...s,
        groups: this.enrollments
          .filter((e) => e.studentId === s.id)
          .map((e) => ({ groupId: e.groupId, name: this.group(e.groupId).name, active: !e.to, due: this.balance(s.id, e.groupId) }))
          .filter((g) => g.active || g.due !== 0),
        payments: [...this.payments.values()]
          .filter((p) => p.studentId === s.id)
          .slice(-5)
          .map((p) => ({ id: p.id, amount: p.amount, day: dayOf(p.at), voided: !!p.voided })),
      }));
  }

  /** What was collected in a month per group, and the teacher's share of it. */
  report(actor: string, args: { month?: string }) {
    this.need(actor, 'owner');
    const month = args.month || monthOf(this.store.now());
    return [...this.groups.values()].map((g) => {
      const collected = [...this.payments.values()]
        .filter((p) => p.groupId === g.id && !p.voided && monthOf(p.at) === month)
        .reduce((sum, p) => sum + p.amount, 0);
      const teacherShare = Math.floor((collected * g.teacherPercent) / 100);
      return { group: g.name, teacher: g.teacher, collected, teacherShare, centerShare: collected - teacherShare };
    });
  }

  cards(actor: string, args: { groupId: string }) {
    this.need(actor);
    this.group(args.groupId);
    return this.enrollments
      .filter((e) => e.groupId === args.groupId && !e.to)
      .map((e) => {
        const s = this.student(e.studentId);
        const qr = qrcode(0, 'M');
        qr.addData(s.code);
        qr.make();
        return { name: s.name, code: s.code, svg: qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }) };
      });
  }

  view(actor: string) {
    return {
      ...this.baseView(actor),
      // Today's groups come first.
      today: new Date(dayOf(this.store.now())).getUTCDay(),
      groups: [...this.groups.values()].sort((a, b) => {
        const today = new Date(dayOf(this.store.now())).getUTCDay();
        return Number(b.days.includes(today)) - Number(a.days.includes(today)) || a.time.localeCompare(b.time);
      }),
      settings: this.settings,
      studentCount: this.students.size,
      // Changes whenever anything is recorded, so open lists on other devices reload.
      version: this.store.all().length,
    };
  }
}
