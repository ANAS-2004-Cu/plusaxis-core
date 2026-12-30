// Clinics: patients, bookings and the queue, fees at reception, and the doctor's notes and prescriptions.
import { randomInt, randomUUID } from 'node:crypto';
import type { Event, EventStore } from '../core/events.ts';
import { Business, mergeSettings, money, text } from '../core/business.ts';
import { dayOf, egyptPhone, isDate, latinDigits, pounds, whatsappLink } from '../core/contact.ts';

export type Doctor = { id: string; name: string; specialty: string; fee: number; followupFee: number; user: string };
export type Patient = { id: string; code: string; name: string; phone: string; birthYear: number; alerts: string };
export type ApptStatus = 'booked' | 'waiting' | 'in' | 'done' | 'cancelled';
export type Appt = {
  id: string; patientId: string; doctorId: string; day: string; time: string; followup: boolean; fee: number;
  status: ApptStatus; queue: number; paid: number;
};
export type Drug = { name: string; dose: string };
export type Visit = { apptId: string; patientId: string; doctorId: string; day: string; diagnosis: string; notes: string; drugs: Drug[]; nextVisit: string };
export type ClinicSettings = {
  shopName: string; address: string; freeFollowupDays: number; payBeforeEntry: boolean;
  receptionSeesRecords: boolean; cashierCanRefund: boolean; reminderMessage: string;
};
const DEFAULTS: ClinicSettings = {
  shopName: 'العيادة', address: '', freeFollowupDays: 14, payBeforeEntry: true, receptionSeesRecords: false, cashierCanRefund: false,
  reminderMessage: 'تذكير من {clinic}: ميعاد {patient} مع {doctor} يوم {date} {time}',
};
const long = (v: unknown) => String(v ?? '').trim().slice(0, 2000);

export class Clinic extends Business {
  doctors = new Map<string, Doctor>();
  patients = new Map<string, Patient>();
  appts = new Map<string, Appt>();
  visits = new Map<string, Visit>();
  settings = DEFAULTS;
  commands = [...this.coreCommands, 'saveDoctor', 'savePatient', 'book', 'arrive', 'pay', 'setStatus', 'saveVisit', 'saveSettings'] as const;
  queries = ['findPatients', 'patientFile', 'dayList', 'drugNames', 'report'] as const;

  constructor(store: EventStore) {
    super(store);
    this.load();
  }

  protected applyOwn(e: Event) {
    const p = e.payload as any;
    if (e.type === 'doctor.saved') this.doctors.set(p.id, p);
    else if (e.type === 'patient.saved') this.patients.set(p.id, p);
    else if (e.type === 'appt.booked') this.appts.set(p.id, { ...p, status: 'booked', queue: 0, paid: 0 });
    else if (e.type === 'appt.arrived') Object.assign(this.appts.get(p.id)!, { status: 'waiting', queue: p.queue, day: p.day });
    else if (e.type === 'appt.paid') {
      this.appts.get(p.id)!.paid += p.amount;
      this.shift(p.shiftId).sales += p.amount;
    } else if (e.type === 'appt.status') {
      const appt = this.appts.get(p.id)!;
      appt.status = p.status;
      if (p.refund) {
        appt.paid -= p.refund;
        this.shift(p.shiftId).refunds += p.refund;
      }
    } else if (e.type === 'visit.saved') {
      this.visits.set(p.apptId, p);
      this.appts.get(p.apptId)!.status = 'done';
    } else if (e.type === 'settings.saved') this.settings = { ...DEFAULTS, ...p };
  }

  private today() {
    return dayOf(this.store.now());
  }
  private doctor(id: string): Doctor {
    const d = this.doctors.get(id);
    if (!d) throw new Error('الدكتور مش موجود');
    return d;
  }
  private patient(id: string): Patient {
    const p = this.patients.get(id);
    if (!p) throw new Error('المريض مش موجود');
    return p;
  }
  private appt(id: string): Appt {
    const a = this.appts.get(id);
    if (!a || a.status === 'cancelled') throw new Error('الحجز مش موجود');
    return a;
  }
  private isOwner(actor: string) {
    return this.users.get(actor)?.role === 'owner';
  }
  private canSeeRecords(actor: string) {
    return this.isOwner(actor) || this.settings.receptionSeesRecords || [...this.doctors.values()].some((d) => d.user === actor);
  }

  saveDoctor(actor: string, args: { id?: string; name: string; specialty?: string; fee: number; followupFee?: number; user?: string }) {
    this.need(actor, 'owner');
    if (args.id) this.doctor(args.id);
    const user = String(args.user ?? '');
    if (user && !this.users.has(user)) throw new Error('المستخدم مش موجود');
    const id = args.id ?? randomUUID();
    this.emit('doctor.saved', { id, name: text(args.name, 'اسم الدكتور'), specialty: String(args.specialty ?? '').slice(0, 60), fee: money(args.fee, 'سعر الكشف'), followupFee: money(args.followupFee ?? 0, 'سعر الإعادة'), user }, actor);
    return id;
  }

  savePatient(actor: string, args: { id?: string; name: string; phone: string; birthYear?: number; alerts?: string }) {
    this.need(actor);
    const before = args.id ? this.patient(args.id) : undefined;
    const year = Number(args.birthYear ?? 0);
    if (year && (!Number.isInteger(year) || year < 1900 || year > Number(this.today().slice(0, 4)))) throw new Error('سنة الميلاد غير صحيحة');
    let code = before?.code;
    while (!code || (!before && [...this.patients.values()].some((p) => p.code === code))) code = String(randomInt(10_000, 1_000_000));
    const id = before?.id ?? randomUUID();
    this.emit('patient.saved', { id, code, name: text(args.name, 'اسم المريض'), phone: egyptPhone(args.phone, 'موبايل المريض', true), birthYear: year, alerts: long(args.alerts) }, actor);
    return id;
  }

  /** A visit soon after the last one is a follow-up. The price is fixed when booking. */
  private price(patientId: string, doctor: Doctor, day: string) {
    const last = [...this.visits.values()].filter((v) => v.patientId === patientId && v.doctorId === doctor.id && v.day <= day).map((v) => v.day).sort().at(-1);
    const followup = !!last && (Date.parse(day) - Date.parse(last)) / 86_400_000 <= this.settings.freeFollowupDays;
    return { followup, fee: followup ? doctor.followupFee : doctor.fee };
  }

  /** `walkIn` puts the patient straight into today's queue. */
  book(actor: string, args: { patientId: string; doctorId: string; day?: string; time?: string; walkIn?: boolean }) {
    this.need(actor);
    this.patient(args.patientId);
    const doctor = this.doctor(args.doctorId);
    const day = args.walkIn || !args.day ? this.today() : args.day;
    if (!isDate(day) || day < this.today()) throw new Error('تاريخ الحجز غير صحيح');
    const time = String(args.time ?? '');
    if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('الميعاد غير صحيح');
    const live = [...this.appts.values()].filter((a) => a.doctorId === doctor.id && a.day === day && a.status !== 'cancelled');
    if (live.some((a) => a.patientId === args.patientId && a.status !== 'done')) throw new Error('المريض محجوز بالفعل في اليوم ده');
    if (time && live.some((a) => a.time === time && a.status === 'booked')) throw new Error('الميعاد ده محجوز');
    const id = randomUUID();
    this.emit('appt.booked', { id, patientId: args.patientId, doctorId: doctor.id, day, time, ...this.price(args.patientId, doctor, day) }, actor);
    if (args.walkIn) this.arrive(actor, { id });
    return id;
  }

  arrive(actor: string, args: { id: string }) {
    this.need(actor);
    const appt = this.appt(args.id);
    if (appt.status !== 'booked') throw new Error('المريض مسجل حضوره');
    const today = this.today();
    const queue = 1 + Math.max(0, ...[...this.appts.values()].filter((a) => a.doctorId === appt.doctorId && a.day === today).map((a) => a.queue));
    this.emit('appt.arrived', { id: appt.id, queue, day: today }, actor);
    return queue;
  }

  pay(actor: string, args: { id: string }) {
    this.need(actor);
    const appt = this.appt(args.id);
    const due = appt.fee - appt.paid;
    if (due <= 0) throw new Error('مدفوع بالفعل');
    const shift = this.activeShift();
    this.emit('appt.paid', { id: appt.id, amount: due, shiftId: shift.id }, actor);
    return due;
  }

  setStatus(actor: string, args: { id: string; status: ApptStatus }) {
    this.need(actor);
    const appt = this.appt(args.id);
    if (args.status === 'cancelled') {
      if (appt.status === 'done') throw new Error('الكشف خلص');
      if (appt.paid && !this.settings.cashierCanRefund) this.need(actor, 'owner');
      const shiftId = appt.paid ? this.activeShift().id : undefined;
      this.emit('appt.status', { id: appt.id, status: 'cancelled', refund: appt.paid, shiftId }, actor);
    } else if (args.status === 'in') {
      if (appt.status !== 'waiting') throw new Error('المريض مش في الانتظار');
      if (this.settings.payBeforeEntry && appt.paid < appt.fee && !this.isOwner(actor)) throw new Error('ادفع الكشف الأول');
      this.emit('appt.status', { id: appt.id, status: 'in' }, actor);
    } else throw new Error('حالة غير صحيحة');
  }

  saveVisit(actor: string, args: { apptId: string; diagnosis?: string; notes?: string; drugs?: Drug[]; nextVisit?: string }) {
    this.need(actor);
    const appt = this.appt(args.apptId);
    const doctor = this.doctor(appt.doctorId);
    if (!this.isOwner(actor) && doctor.user !== actor) throw new Error('الروشتة بيكتبها الدكتور');
    if (appt.status === 'booked') throw new Error('المريض لسه ما حضرش');
    const drugs = (args.drugs ?? []).slice(0, 30).map((d) => ({ name: text(d.name, 'اسم الدوا'), dose: String(d.dose ?? '').trim().slice(0, 120) }));
    const nextVisit = String(args.nextVisit ?? '');
    if (nextVisit && !isDate(nextVisit)) throw new Error('تاريخ الإعادة غير صحيح');
    this.emit('visit.saved', { apptId: appt.id, patientId: appt.patientId, doctorId: doctor.id, day: appt.day, diagnosis: long(args.diagnosis), notes: long(args.notes), drugs, nextVisit }, actor);
  }

  saveSettings(actor: string, args: Record<string, unknown>) {
    this.need(actor, 'owner');
    this.emit('settings.saved', mergeSettings(args, this.settings, DEFAULTS), actor);
  }

  private line(a: Appt) {
    const p = this.patient(a.patientId);
    const d = this.doctor(a.doctorId);
    const message = this.settings.reminderMessage.replace(/\{(\w+)\}/g, (m, k) => (({ clinic: this.settings.shopName, patient: p.name, doctor: d.name, date: a.day, time: a.time }) as Record<string, string>)[k] ?? m);
    return { ...a, patient: p.name, code: p.code, alerts: p.alerts, doctor: d.name, canTreat: d.user, reminder: whatsappLink(p.phone, message) };
  }

  findPatients(actor: string, args: { q?: string }) {
    this.need(actor);
    const q = latinDigits(String(args.q ?? '')).toLowerCase();
    return [...this.patients.values()].filter((p) => !q || p.name.toLowerCase().includes(q) || p.phone.includes(q) || p.code === q).slice(-30).reverse();
  }

  patientFile(actor: string, args: { patientId: string }) {
    this.need(actor);
    const patient = this.patient(args.patientId);
    if (!this.canSeeRecords(actor)) throw new Error('الملف الطبي للدكتور بس');
    return { patient, visits: [...this.visits.values()].filter((v) => v.patientId === patient.id).reverse().map((v) => ({ ...v, doctor: this.doctor(v.doctorId).name })) };
  }

  dayList(actor: string, args: { day: string }) {
    this.need(actor);
    return [...this.appts.values()].filter((a) => a.day === args.day && a.status !== 'cancelled').sort((a, b) => a.time.localeCompare(b.time)).map((a) => this.line(a));
  }

  drugNames(actor: string) {
    this.need(actor);
    return [...new Set([...this.visits.values()].flatMap((v) => v.drugs.map((d) => d.name)))].slice(-300);
  }

  report(actor: string, args: { from?: string; to?: string }) {
    this.need(actor, 'owner');
    const from = args.from || this.today();
    const to = args.to || this.today();
    const inRange = [...this.appts.values()].filter((a) => a.day >= from && a.day <= to && a.status !== 'cancelled');
    return {
      from, to,
      doctors: [...this.doctors.values()].map((d) => {
        const mine = inRange.filter((a) => a.doctorId === d.id);
        return { name: d.name, exams: mine.filter((a) => !a.followup).length, followups: mine.filter((a) => a.followup).length, collected: mine.reduce((s, a) => s + a.paid, 0) };
      }),
    };
  }

  summary(): [string, string][] {
    const today = [...this.appts.values()].filter((a) => a.day === this.today() && a.status !== 'cancelled');
    return [['تحصيل النهارده', pounds(today.reduce((s, a) => s + a.paid, 0))], ['حجوزات النهارده', String(today.length)], ['في الانتظار', String(today.filter((a) => a.status === 'waiting').length)]];
  }

  view(actor: string) {
    this.need(actor);
    return {
      ...this.baseView(actor),
      settings: this.settings,
      today: this.today(),
      doctors: [...this.doctors.values()],
      // No diagnosis or prescription here: this is on the reception screen.
      queue: [...this.appts.values()].filter((a) => a.day === this.today() && a.status !== 'cancelled').sort((a, b) => (a.queue || 9999) - (b.queue || 9999) || a.time.localeCompare(b.time)).map((a) => this.line(a)),
      canSeeRecords: this.canSeeRecords(actor),
      version: this.store.count(),
    };
  }

  /** For the waiting-room screen: numbers only, no patient names. */
  publicData() {
    const today = [...this.appts.values()].filter((a) => a.day === this.today());
    return {
      name: this.settings.shopName,
      screen: [...this.doctors.values()].map((d) => [d.name, `الدور ${Math.max(0, ...today.filter((a) => a.doctorId === d.id && (a.status === 'in' || a.status === 'done')).map((a) => a.queue)) || '-'} · منتظر ${today.filter((a) => a.doctorId === d.id && a.status === 'waiting').length}`]),
    };
  }
}
