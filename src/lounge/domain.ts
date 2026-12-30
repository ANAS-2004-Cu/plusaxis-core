// Time-based shops (PlayStation, billiards, net cafe). All money is in piasters (integers).
import { randomUUID } from 'node:crypto';
import type { Event, EventStore } from '../core/events.ts';
import { hashPin, type Role, type User } from '../core/auth.ts';

export type Order = { name: string; price: number; qty: number };
export type Play = {
  id: string;
  stationId: string;
  ratePerHour: number;
  startedAt: number;
  orders: Order[];
  endedAt?: number;
  total?: number;
  voided?: { by: string; reason: string };
};
export type Shift = {
  id: string;
  cashier: string;
  openedAt: number;
  openingCash: number;
  sales: number;
  refunds: number;
  closedAt?: number;
  countedCash?: number;
};
export type State = {
  users: Map<string, User>;
  stations: Map<string, { id: string; name: string; ratePerHour: number }>;
  plays: Map<string, Play>;
  shifts: Shift[];
};

export const emptyState = (): State => ({ users: new Map(), stations: new Map(), plays: new Map(), shifts: [] });

export const openShiftOf = (s: State) => s.shifts.find((x) => !x.closedAt);
export const expectedCash = (shift: Shift) => shift.openingCash + shift.sales - shift.refunds;
export const playOn = (s: State, stationId: string) =>
  [...s.plays.values()].find((p) => p.stationId === stationId && p.endedAt === undefined);

/** Every started minute is charged. */
export function timeCost(ratePerHour: number, startedAt: number, endedAt: number): number {
  const minutes = Math.ceil(Math.max(0, endedAt - startedAt) / 60_000);
  return Math.ceil((minutes * ratePerHour) / 60);
}
export const ordersCost = (orders: Order[]) => orders.reduce((sum, o) => sum + o.price * o.qty, 0);

export function apply(s: State, e: Event): State {
  const p = e.payload;
  switch (e.type) {
    case 'user.added':
      s.users.set(p.name, p as User);
      break;
    case 'station.saved':
      s.stations.set(p.id, { id: p.id, name: p.name, ratePerHour: p.ratePerHour });
      break;
    case 'shift.opened':
      s.shifts.push({ id: p.shiftId, cashier: e.actor, openedAt: e.at, openingCash: p.openingCash, sales: 0, refunds: 0 });
      break;
    case 'play.started':
      s.plays.set(p.playId, { id: p.playId, stationId: p.stationId, ratePerHour: p.ratePerHour, startedAt: e.at, orders: [] });
      break;
    case 'play.ordered':
      s.plays.get(p.playId)!.orders.push({ name: p.name, price: p.price, qty: p.qty });
      break;
    case 'play.ended':
      Object.assign(s.plays.get(p.playId)!, { endedAt: e.at, total: p.total });
      s.shifts.find((x) => x.id === p.shiftId)!.sales += p.total;
      break;
    case 'play.voided':
      s.plays.get(p.playId)!.voided = { by: e.actor, reason: p.reason };
      s.shifts.find((x) => x.id === p.shiftId)!.refunds += p.amount;
      break;
    case 'shift.closed':
      Object.assign(s.shifts.find((x) => x.id === p.shiftId)!, { closedAt: e.at, countedCash: p.countedCash });
      break;
  }
  return s;
}

function money(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Error(`${label} غير صحيح`);
  return value as number;
}
function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 80) throw new Error(`${label} مطلوب`);
  return value.trim();
}

export class Lounge {
  state: State;
  private store: EventStore;

  constructor(store: EventStore) {
    this.store = store;
    this.state = store.all().reduce(apply, emptyState());
  }

  private emit(type: string, payload: Record<string, any>, actor: string) {
    const event = this.store.append(type, payload, actor);
    apply(this.state, event);
    return event;
  }

  private need(actor: string, role?: Role) {
    const user = this.state.users.get(actor);
    if (!user) throw new Error('لازم تسجل دخول');
    if (role === 'owner' && user.role !== 'owner') throw new Error('العملية دي لصاحب المحل بس');
  }

  private activeShift(): Shift {
    const shift = openShiftOf(this.state);
    if (!shift) throw new Error('افتح وردية الأول');
    return shift;
  }

  private running(playId: string): Play {
    const play = this.state.plays.get(playId);
    if (!play || play.endedAt !== undefined) throw new Error('الجلسة دي مش شغالة');
    return play;
  }

  /** The first user is the owner and needs no login; after that only an owner adds users. */
  addUser(actor: string | null, args: { name: string; pin: string; role: Role }) {
    const first = this.state.users.size === 0;
    if (!first) this.need(actor ?? '', 'owner');
    const name = text(args.name, 'الاسم');
    if (this.state.users.has(name)) throw new Error('الاسم ده موجود');
    if (!/^\d{4,8}$/.test(args.pin)) throw new Error('الرقم السري من 4 إلى 8 أرقام');
    const role: Role = first ? 'owner' : args.role === 'owner' ? 'owner' : 'cashier';
    this.emit('user.added', { name, role, ...hashPin(args.pin) }, actor ?? name);
  }

  saveStation(actor: string, args: { id?: string; name: string; ratePerHour: number }) {
    this.need(actor, 'owner');
    if (args.id && !this.state.stations.has(args.id)) throw new Error('الجهاز مش موجود');
    const id = args.id ?? randomUUID();
    this.emit('station.saved', { id, name: text(args.name, 'اسم الجهاز'), ratePerHour: money(args.ratePerHour, 'سعر الساعة') }, actor);
    return id;
  }

  openShift(actor: string, args: { openingCash: number }) {
    this.need(actor);
    if (openShiftOf(this.state)) throw new Error('فيه وردية مفتوحة بالفعل');
    this.emit('shift.opened', { shiftId: randomUUID(), openingCash: money(args.openingCash, 'رصيد الدرج') }, actor);
  }

  start(actor: string, args: { stationId: string }) {
    this.need(actor);
    this.activeShift();
    const station = this.state.stations.get(args.stationId);
    if (!station) throw new Error('الجهاز مش موجود');
    if (playOn(this.state, station.id)) throw new Error('الجهاز شغال بالفعل');
    const playId = randomUUID();
    // The price is fixed when play starts, so changing it later does not affect this customer.
    this.emit('play.started', { playId, stationId: station.id, ratePerHour: station.ratePerHour }, actor);
    return playId;
  }

  order(actor: string, args: { playId: string; name: string; price: number; qty: number }) {
    this.need(actor);
    this.running(args.playId);
    const qty = money(args.qty, 'الكمية');
    if (qty < 1 || qty > 1000) throw new Error('الكمية غير صحيحة');
    this.emit('play.ordered', { playId: args.playId, name: text(args.name, 'الصنف'), price: money(args.price, 'السعر'), qty }, actor);
  }

  end(actor: string, args: { playId: string }) {
    this.need(actor);
    const shift = this.activeShift();
    const play = this.running(args.playId);
    const endedAt = Math.max(this.store.now(), play.startedAt);
    const total = timeCost(play.ratePerHour, play.startedAt, endedAt) + ordersCost(play.orders);
    this.emit('play.ended', { playId: play.id, shiftId: shift.id, total }, actor);
    return total;
  }

  voidPlay(actor: string, args: { playId: string; reason: string }) {
    this.need(actor, 'owner');
    const shift = this.activeShift();
    const play = this.state.plays.get(args.playId);
    if (!play || play.total === undefined) throw new Error('مفيش فاتورة بالرقم ده');
    if (play.voided) throw new Error('الفاتورة ملغية بالفعل');
    this.emit('play.voided', { playId: play.id, shiftId: shift.id, amount: play.total, reason: text(args.reason, 'السبب') }, actor);
  }

  closeShift(actor: string, args: { countedCash: number }) {
    this.need(actor);
    const shift = this.activeShift();
    if (shift.cashier !== actor) this.need(actor, 'owner');
    if ([...this.state.plays.values()].some((p) => p.endedAt === undefined)) throw new Error('اقفل الأجهزة الشغالة الأول');
    const countedCash = money(args.countedCash, 'المبلغ المعدود');
    this.emit('shift.closed', { shiftId: shift.id, countedCash }, actor);
    return countedCash - expectedCash(shift);
  }
}
