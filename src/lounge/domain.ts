// Time-based shops (PlayStation, billiards, net cafe). All money is in piasters (integers).
import { randomUUID } from 'node:crypto';
import type { Event, EventStore } from '../core/events.ts';
import { Business, mergeSettings, money, text } from '../core/business.ts';
import { dayOf, pounds } from '../core/contact.ts';
export { expectedCash } from '../core/business.ts';

export type LoungeSettings = { shopName: string; minimumMinutes: number; roundTo: number };
const DEFAULTS: LoungeSettings = { shopName: 'المحل', minimumMinutes: 0, roundTo: 0 };

export type Order = { name: string; price: number; qty: number };
export type Play = {
  id: string;
  stationId: string;
  ratePerHour: number;
  startedAt: number;
  orders: Order[];
  carried?: number;
  endedAt?: number;
  total?: number;
  voided?: { by: string; reason: string };
};
export type Station = { id: string; name: string; ratePerHour: number };

export const openShiftOf = (app: Lounge) => app.openShiftNow();

/** Every started minute is charged. */
export function timeCost(ratePerHour: number, startedAt: number, endedAt: number): number {
  const minutes = Math.ceil(Math.max(0, endedAt - startedAt) / 60_000);
  return Math.ceil((minutes * ratePerHour) / 60);
}
export const ordersCost = (orders: Order[]) => orders.reduce((sum, o) => sum + o.price * o.qty, 0);

export class Lounge extends Business {
  stations = new Map<string, Station>();
  settings: LoungeSettings = DEFAULTS;
  plays = new Map<string, Play>();
  commands = [...this.coreCommands, 'saveStation', 'start', 'order', 'end', 'voidPlay', 'move', 'saveSettings'] as const;
  queries = [] as const;

  constructor(store: EventStore) {
    super(store);
    this.load();
  }

  protected applyOwn(e: Event) {
    const p = e.payload;
    switch (e.type) {
      case 'settings.saved':
        this.settings = { ...DEFAULTS, ...(p as LoungeSettings) };
        break;
      case 'play.moved': {
        // Time already played stays at the old price.
        const play = this.plays.get(p.playId)!;
        Object.assign(play, { stationId: p.stationId, ratePerHour: p.ratePerHour, startedAt: e.at, carried: (play.carried ?? 0) + p.carried });
        break;
      }
      case 'station.saved':
        this.stations.set(p.id, { id: p.id, name: p.name, ratePerHour: p.ratePerHour });
        break;
      case 'play.started':
        this.plays.set(p.playId, { id: p.playId, stationId: p.stationId, ratePerHour: p.ratePerHour, startedAt: e.at, orders: [] });
        break;
      case 'play.ordered':
        this.plays.get(p.playId)!.orders.push({ name: p.name, price: p.price, qty: p.qty });
        break;
      case 'play.ended':
        Object.assign(this.plays.get(p.playId)!, { endedAt: e.at, total: p.total });
        this.shift(p.shiftId).sales += p.total;
        break;
      case 'play.voided':
        this.plays.get(p.playId)!.voided = { by: e.actor, reason: p.reason };
        this.shift(p.shiftId).refunds += p.amount;
        break;
    }
  }

  playOn(stationId: string) {
    return [...this.plays.values()].find((p) => p.stationId === stationId && p.endedAt === undefined);
  }

  summary(): [string, string][] {
    const today = dayOf(this.store.now());
    const done = [...this.plays.values()].filter((p) => p.endedAt && !p.voided && dayOf(p.endedAt) === today);
    return [['تحصيل النهارده', pounds(done.reduce((a, p) => a + (p.total ?? 0), 0))], ['أجهزة شغالة', String([...this.stations.keys()].filter((id) => this.playOn(id)).length)]];
  }

  view(actor: string) {
    return {
      ...this.baseView(actor),
      settings: this.settings,
      stations: [...this.stations.values()].map((st) => ({ ...st, play: this.playOn(st.id) ?? null })),
      recent: [...this.plays.values()]
        .filter((p) => p.total !== undefined)
        .sort((a, b) => b.endedAt! - a.endedAt!)
        .slice(0, 8)
        .map((p) => ({ id: p.id, station: this.stations.get(p.stationId)?.name, total: p.total, voided: !!p.voided })),
    };
  }

  private running(playId: string): Play {
    const play = this.plays.get(playId);
    if (!play || play.endedAt !== undefined) throw new Error('الجلسة دي مش شغالة');
    return play;
  }

  protected beforeClose() {
    if ([...this.plays.values()].some((p) => p.endedAt === undefined)) throw new Error('اقفل الأجهزة الشغالة الأول');
  }

  saveStation(actor: string, args: { id?: string; name: string; ratePerHour: number }) {
    this.need(actor, 'owner');
    if (args.id && !this.stations.has(args.id)) throw new Error('الجهاز مش موجود');
    const id = args.id ?? randomUUID();
    this.emit('station.saved', { id, name: text(args.name, 'اسم الجهاز'), ratePerHour: money(args.ratePerHour, 'سعر الساعة') }, actor);
    return id;
  }

  start(actor: string, args: { stationId: string }) {
    this.need(actor);
    this.activeShift();
    const station = this.stations.get(args.stationId);
    if (!station) throw new Error('الجهاز مش موجود');
    if (this.playOn(station.id)) throw new Error('الجهاز شغال بالفعل');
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
    const { minimumMinutes, roundTo } = this.settings;
    const billedEnd = play.carried ? endedAt : Math.max(endedAt, play.startedAt + minimumMinutes * 60_000);
    let time = (play.carried ?? 0) + timeCost(play.ratePerHour, play.startedAt, billedEnd);
    if (roundTo) time = Math.ceil(time / roundTo) * roundTo;
    const total = time + ordersCost(play.orders);
    this.emit('play.ended', { playId: play.id, shiftId: shift.id, total }, actor);
    return total;
  }

  /** Moves a running customer to another device. */
  move(actor: string, args: { playId: string; stationId: string }) {
    this.need(actor);
    const play = this.running(args.playId);
    const station = this.stations.get(args.stationId);
    if (!station) throw new Error('الجهاز مش موجود');
    if (this.playOn(station.id)) throw new Error('الجهاز شغال بالفعل');
    const carried = timeCost(play.ratePerHour, play.startedAt, Math.max(this.store.now(), play.startedAt));
    this.emit('play.moved', { playId: play.id, stationId: station.id, ratePerHour: station.ratePerHour, carried }, actor);
  }

  saveSettings(actor: string, args: Record<string, unknown>) {
    this.need(actor, 'owner');
    this.emit('settings.saved', mergeSettings(args, this.settings, DEFAULTS), actor);
  }

  voidPlay(actor: string, args: { playId: string; reason: string }) {
    this.need(actor, 'owner');
    const shift = this.activeShift();
    const play = this.plays.get(args.playId);
    if (!play || play.total === undefined) throw new Error('مفيش فاتورة بالرقم ده');
    if (play.voided) throw new Error('الفاتورة ملغية بالفعل');
    this.emit('play.voided', { playId: play.id, shiftId: shift.id, amount: play.total, reason: text(args.reason, 'السبب') }, actor);
  }
}
