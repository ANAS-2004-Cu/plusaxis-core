// What every product shares: users, roles, cashier shifts and the cash drawer.
import { randomUUID } from 'node:crypto';
import type { Event, EventStore } from './events.ts';
import { hashPin, type Role, type User } from './auth.ts';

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

export const expectedCash = (shift: Shift) => shift.openingCash + shift.sales - shift.refunds;

export function money(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Error(`${label} غير صحيح`);
  return value as number;
}
/** Applies the changed keys over the current settings, keeping each value's type. */
export function mergeSettings<T extends object>(input: Record<string, unknown>, current: T, defaults: T): T {
  const next: any = { ...current };
  for (const [key, fallback] of Object.entries(defaults)) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== typeof fallback) throw new Error('قيمة غير صحيحة في الإعدادات');
    if (typeof value === 'number' && (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER || (Number.isInteger(fallback) && !/Percent$/.test(key) && !Number.isInteger(value)))) throw new Error('رقم غير صحيح في الإعدادات');
    if (typeof value === 'string' && value.length > 300) throw new Error('النص طويل');
    next[key] = typeof value === 'string' ? value.trim() : value;
  }
  return next;
}

export function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 80) throw new Error(`${label} مطلوب`);
  return value.trim();
}

export abstract class Business {
  users = new Map<string, User>();
  shifts: Shift[] = [];
  store: EventStore;

  readonly coreCommands = ['addUser', 'changePin', 'removeUser', 'openShift', 'closeShift', 'expense'] as const;

  /** Names of the methods a logged-in device may call. */
  abstract commands: readonly string[];
  abstract queries: readonly string[];
  abstract view(actor: string): Record<string, unknown>;
  /** A few headline numbers for the owner's remote dashboard. */
  abstract summary(): [string, string][];
  protected abstract applyOwn(e: Event): void;

  constructor(store: EventStore) {
    this.store = store;
  }

  /** Subclasses call this once their own fields exist. */
  protected load() {
    for (const e of this.store.all()) this.apply(e);
  }

  private apply(e: Event) {
    const p = e.payload;
    if (e.type === 'user.added') this.users.set(p.name, p as User);
    else if (e.type === 'user.changed') Object.assign(this.users.get(p.name)!, { salt: p.salt, pinHash: p.pinHash });
    else if (e.type === 'user.removed') this.users.delete(p.name);
    else if (e.type === 'cash.spent') this.shift(p.shiftId).refunds += p.amount;
    else if (e.type === 'shift.opened') {
      this.shifts.push({ id: p.shiftId, cashier: e.actor, openedAt: e.at, openingCash: p.openingCash, sales: 0, refunds: 0 });
    } else if (e.type === 'shift.closed') Object.assign(this.shift(p.shiftId), { closedAt: e.at, countedCash: p.countedCash });
    else this.applyOwn(e);
  }

  protected emit(type: string, payload: Record<string, any>, actor: string) {
    const event = this.store.append(type, payload, actor);
    this.apply(event);
    return event;
  }

  protected need(actor: string, role?: Role) {
    const user = this.users.get(actor);
    if (!user) throw new Error('لازم تسجل دخول');
    if (role === 'owner' && user.role !== 'owner') throw new Error('العملية دي لصاحب المكان بس');
  }

  protected shift(id: string): Shift {
    return this.shifts.find((x) => x.id === id)!;
  }

  openShiftNow(): Shift | undefined {
    return this.shifts.find((x) => !x.closedAt);
  }

  protected activeShift(): Shift {
    const shift = this.openShiftNow();
    if (!shift) throw new Error('افتح وردية الأول');
    return shift;
  }

  protected seesCash(role: Role) {
    return role === 'owner';
  }

  /** The part of the screen state that every product has. */
  protected baseView(actor: string) {
    const user = this.users.get(actor)!;
    const shift = this.openShiftNow();
    return {
      now: this.store.now(),
      me: { name: user.name, role: user.role },
      pending: this.store.pendingCount(),
      users: user.role === 'owner' ? [...this.users.values()].map((u) => ({ name: u.name, role: u.role })) : [],
      // The expected cash is hidden from cashiers so the drawer count stays honest.
      shift: shift ? { cashier: shift.cashier, expected: this.seesCash(user.role) ? expectedCash(shift) : null } : null,
    };
  }

  /** The first user is the owner and needs no login; after that only an owner adds users. */
  addUser(actor: string | null, args: { name: string; pin: string; role: Role }) {
    const first = this.users.size === 0;
    if (!first) this.need(actor ?? '', 'owner');
    const name = text(args.name, 'الاسم');
    if (this.users.has(name)) throw new Error('الاسم ده موجود');
    if (!/^\d{4,8}$/.test(args.pin)) throw new Error('الرقم السري من 4 إلى 8 أرقام');
    const role: Role = first ? 'owner' : args.role === 'owner' ? 'owner' : 'cashier';
    this.emit('user.added', { name, role, ...hashPin(args.pin) }, actor ?? name);
  }

  /** Anyone changes their own PIN; the owner can reset anyone's. */
  changePin(actor: string, args: { name?: string; pin: string }) {
    this.need(actor);
    const name = args.name || actor;
    if (name !== actor) this.need(actor, 'owner');
    if (!this.users.has(name)) throw new Error('المستخدم مش موجود');
    if (!/^\d{4,8}$/.test(args.pin)) throw new Error('الرقم السري من 4 إلى 8 أرقام');
    this.emit('user.changed', { name, ...hashPin(args.pin) }, actor);
  }

  removeUser(actor: string, args: { name: string }) {
    this.need(actor, 'owner');
    if (args.name === actor) throw new Error('ما ينفعش تحذف نفسك');
    if (!this.users.has(args.name)) throw new Error('المستخدم مش موجود');
    this.emit('user.removed', { name: args.name }, actor);
  }

  /** Money taken out of the drawer for something other than a refund. */
  expense(actor: string, args: { amount: number; reason: string }) {
    this.need(actor);
    const shift = this.activeShift();
    const amount = money(args.amount, 'المبلغ');
    this.emit('cash.spent', { shiftId: shift.id, amount, reason: text(args.reason, 'السبب') }, actor);
  }

  openShift(actor: string, args: { openingCash: number }) {
    this.need(actor);
    if (this.openShiftNow()) throw new Error('فيه وردية مفتوحة بالفعل');
    this.emit('shift.opened', { shiftId: randomUUID(), openingCash: money(args.openingCash, 'رصيد الدرج') }, actor);
  }

  protected beforeClose() {}

  closeShift(actor: string, args: { countedCash: number }) {
    this.need(actor);
    const shift = this.activeShift();
    if (shift.cashier !== actor) this.need(actor, 'owner');
    this.beforeClose();
    const countedCash = money(args.countedCash, 'المبلغ المعدود');
    this.emit('shift.closed', { shiftId: shift.id, countedCash }, actor);
    return countedCash - expectedCash(shift);
  }
}
