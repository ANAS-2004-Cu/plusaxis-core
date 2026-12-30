// Restaurants and cafes: menu dishes with recipes, kitchen screen, tables and the till.
import { randomUUID } from 'node:crypto';
import type { Event, EventStore } from '../core/events.ts';
import { money, text } from '../core/business.ts';
import { Retail, RETAIL_DEFAULTS, count, type RetailSettings } from '../core/retail.ts';

export type Dish = { id: string; name: string; section: string; price: number; available: boolean; recipe: { itemId: string; qty: number }[] };
export type OrderStatus = 'new' | 'ready' | 'served' | 'paid' | 'cancelled';
export type Order = {
  id: string; number: number; table: string; at: number; status: OrderStatus;
  lines: { dishId: string; name: string; qty: number; price: number; note: string }[];
};
export type RestaurantSettings = RetailSettings & { servicePercent: number; cashierCanCancel: boolean };
const DEFAULTS: RestaurantSettings = { ...RETAIL_DEFAULTS, shopName: 'المطعم', allowNegative: true, servicePercent: 0, cashierCanCancel: false };
const SERVICE = 'service'; // the table-service line on a bill

export class Restaurant extends Retail {
  dishes = new Map<string, Dish>();
  orders = new Map<string, Order>();
  settings: RestaurantSettings = DEFAULTS;
  commands = [...this.coreCommands, ...this.retailCommands.filter((c) => c !== 'sell'), 'saveDish', 'placeOrder', 'setStatus', 'payOrder'] as const;
  queries = this.retailQueries;

  constructor(store: EventStore) {
    super(store);
    this.load();
  }

  protected defaultSettings() {
    return DEFAULTS;
  }

  protected applyOwn(e: Event) {
    const p = e.payload as any;
    if (e.type === 'dish.saved') this.dishes.set(p.id, p);
    else if (e.type === 'order.placed') this.orders.set(p.id, { ...p, at: e.at, status: 'new' });
    else if (e.type === 'order.status') this.orders.get(p.id)!.status = p.status;
    else {
      super.applyOwn(e);
      // Paying is one event, so a power cut cannot take the money and leave the order open.
      if (e.type === 'sale.made' && p.sale.orderId) this.orders.get(p.sale.orderId)!.status = 'paid';
    }
  }

  saveDish(actor: string, args: { id?: string; name: string; section?: string; price: number; available?: boolean; recipe?: { itemId: string; qty: number }[] }) {
    this.need(actor, 'owner');
    const before = args.id ? this.dishes.get(args.id) : undefined;
    if (args.id && !before) throw new Error('الصنف مش في المنيو');
    const recipe = (args.recipe ?? before?.recipe ?? []).map((r) => ({ itemId: this.item(r.itemId).id, qty: count(r.qty) }));
    const id = args.id ?? randomUUID();
    this.emit('dish.saved', { id, name: text(args.name, 'اسم الطبق'), section: String(args.section ?? '').trim().slice(0, 40) || 'عام', price: money(args.price, 'السعر'), available: args.available ?? true, recipe }, actor);
    return id;
  }

  private dish(id: string): Dish {
    const dish = this.dishes.get(id);
    if (!dish) throw new Error('الصنف مش في المنيو');
    return dish;
  }

  /** The number restarts every day so it is easy to call out. */
  placeOrder(actor: string, args: { table?: string; lines: { dishId: string; qty: number; note?: string }[] }) {
    this.need(actor);
    if (!Array.isArray(args.lines) || !args.lines.length || args.lines.length > 60) throw new Error('الطلب فاضي');
    const lines = args.lines.map((l) => {
      const dish = this.dish(l.dishId);
      if (!dish.available) throw new Error(`${dish.name} مش متاح`);
      return { dishId: dish.id, name: dish.name, price: dish.price, qty: count(l.qty), note: String(l.note ?? '').slice(0, 80) };
    });
    const day = (at: number) => new Date(at).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
    const number = 1 + [...this.orders.values()].filter((o) => day(o.at) === day(this.store.now())).length;
    this.emit('order.placed', { id: randomUUID(), number, table: String(args.table ?? '').trim().slice(0, 20), lines }, actor);
    return number;
  }

  private open(id: string): Order {
    const order = this.orders.get(id);
    if (!order || order.status === 'paid' || order.status === 'cancelled') throw new Error('الطلب مقفول');
    return order;
  }

  setStatus(actor: string, args: { id: string; status: OrderStatus }) {
    this.need(actor);
    this.open(args.id);
    if (!['ready', 'served', 'cancelled'].includes(args.status)) throw new Error('حالة غير صحيحة');
    if (args.status === 'cancelled' && !this.settings.cashierCanCancel) this.need(actor, 'owner');
    this.emit('order.status', { id: args.id, status: args.status }, actor);
  }

  protected priced(itemId: string) {
    return this.dish(itemId);
  }
  protected consumption(line: { itemId: string; qty: number }) {
    if (line.itemId === SERVICE) return [];
    return this.dish(line.itemId).recipe.map((r) => ({ itemId: r.itemId, qty: r.qty * line.qty }));
  }

  private serviceOn(order: Order) {
    if (!order.table) return 0;
    const food = order.lines.reduce((sum, l) => sum + l.price * l.qty, 0);
    return Math.round((food * this.settings.servicePercent) / 100);
  }

  /** The customer pays the prices in force when they ordered. */
  payOrder(actor: string, args: { id: string; discount?: number }) {
    const order = this.open(args.id);
    const lines = order.lines.map((l) => ({ itemId: l.dishId, name: l.name, price: l.price, qty: l.qty }));
    const service = this.serviceOn(order);
    if (service) lines.push({ itemId: SERVICE, name: 'خدمة', price: service, qty: 1 });
    return this.bill(actor, lines, { discount: args.discount, orderId: order.id });
  }

  view(actor: string) {
    return {
      ...super.view(actor),
      dishes: [...this.dishes.values()],
      orders: [...this.orders.values()].filter((o) => o.status !== 'paid' && o.status !== 'cancelled')
        .map((o) => ({ ...o, total: o.lines.reduce((sum, l) => sum + l.price * l.qty, 0) + this.serviceOn(o) })),
    };
  }

  /** Shown to customers without signing in: names and prices only. */
  publicData() {
    return { name: this.settings.shopName, dishes: [...this.dishes.values()].filter((d) => d.available).map(({ name, section, price }) => ({ name, section, price })) };
  }
}
