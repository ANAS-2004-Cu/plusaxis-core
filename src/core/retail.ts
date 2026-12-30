// Items, stock batches, sales and customer credit: shared by pharmacies, warehouses and restaurants.
// Quantities are whole numbers in the item's unit; money is in piasters.
import { randomUUID } from 'node:crypto';
import type { Event, EventStore } from './events.ts';
import { Business, mergeSettings, money, text } from './business.ts';
import { dayOf, isDate, pounds } from './contact.ts';

export type Item = { id: string; name: string; barcode: string; unit: string; price: number; min: number; ingredient: string };
export type Batch = { qty: number; expiry: string; cost: number };
export type Portion = { itemId: string; qty: number; expiry: string; cost: number };
export type Line = { itemId: string; name: string; qty: number; price: number };
export type Sale = {
  id: string; at: number; lines: Line[]; discount: number; total: number; cost: number;
  customer: string; credit: boolean; portions: Portion[]; returned?: boolean; orderId?: string;
};
export type RetailSettings = { shopName: string; allowNegative: boolean; expiryWarningDays: number; maxCashierDiscountPercent: number };
export const RETAIL_DEFAULTS: RetailSettings = { shopName: 'المحل', allowNegative: false, expiryWarningDays: 90, maxCashierDiscountPercent: 0 };

export function count(value: unknown, label = 'الكمية'): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > 1_000_000_000) throw new Error(`${label} غير صحيحة`);
  return value as number;
}

export abstract class Retail extends Business {
  items = new Map<string, Item>();
  stock = new Map<string, Batch[]>();
  sales = new Map<string, Sale>();
  debts = new Map<string, number>();
  log: { at: number; actor: string; itemId: string; qty: number; why: string }[] = [];
  settings: RetailSettings = RETAIL_DEFAULTS;

  readonly retailCommands = ['saveItem', 'importItems', 'receive', 'issue', 'recount', 'sell', 'returnSale', 'collect', 'saveSettings'] as const;
  readonly retailQueries = ['findItems', 'alerts', 'report', 'history', 'customers'] as const;

  protected applyOwn(e: Event) {
    const p = e.payload as any;
    switch (e.type) {
      case 'item.saved':
        this.items.set(p.id, p);
        break;
      case 'stock.received':
        this.put(p.itemId, { qty: p.qty, expiry: p.expiry, cost: p.cost });
        this.note(e, p.itemId, p.qty, p.supplier ? 'وارد من ' + p.supplier : 'وارد');
        if (p.shiftId) this.shift(p.shiftId).refunds += p.qty * p.cost;
        break;
      case 'stock.removed':
        for (const portion of p.portions as Portion[]) this.take(portion);
        this.note(e, p.itemId, -p.qty, p.why);
        break;
      case 'sale.made': {
        const sale: Sale = { ...p.sale, at: e.at };
        this.sales.set(sale.id, sale);
        for (const portion of sale.portions) {
          this.take(portion);
          this.note(e, portion.itemId, -portion.qty, 'بيع');
        }
        if (sale.credit) this.debts.set(sale.customer, (this.debts.get(sale.customer) ?? 0) + sale.total);
        else this.shift(p.shiftId).sales += sale.total;
        break;
      }
      case 'sale.returned': {
        const sale = this.sales.get(p.saleId)!;
        sale.returned = true;
        for (const portion of sale.portions) {
          this.put(portion.itemId, { qty: portion.qty, expiry: portion.expiry, cost: portion.cost });
          this.note(e, portion.itemId, portion.qty, 'مرتجع');
        }
        if (sale.credit) this.debts.set(sale.customer, this.debts.get(sale.customer)! - sale.total);
        else this.shift(p.shiftId).refunds += sale.total;
        break;
      }
      case 'debt.collected':
        this.debts.set(p.customer, this.debts.get(p.customer)! - p.amount);
        this.shift(p.shiftId).sales += p.amount;
        break;
      case 'settings.saved':
        this.settings = { ...this.defaultSettings(), ...p };
        break;
    }
  }

  protected defaultSettings(): RetailSettings {
    return RETAIL_DEFAULTS;
  }

  private note(e: Event, itemId: string, qty: number, why: string) {
    this.log.push({ at: e.at, actor: e.actor, itemId, qty, why });
  }
  private put(itemId: string, batch: Batch) {
    const batches = this.stock.get(itemId) ?? [];
    // New stock first fills what was sold before it was entered.
    const short = batches.find((b) => b.qty < 0);
    if (short) {
      const used = Math.min(batch.qty, -short.qty);
      short.qty += used;
      batch = { ...batch, qty: batch.qty - used };
    }
    if (batch.qty > 0) batches.push(batch);
    // Earliest expiry is sold first; undated stock last.
    batches.sort((a, b) => (a.expiry || '9999').localeCompare(b.expiry || '9999'));
    this.stock.set(itemId, batches.filter((b) => b.qty !== 0));
  }
  private take(portion: Portion) {
    const batches = this.stock.get(portion.itemId) ?? [];
    let left = portion.qty;
    for (const b of batches) {
      if (b.expiry !== portion.expiry || b.cost !== portion.cost || b.qty <= 0) continue;
      const used = Math.min(left, b.qty);
      b.qty -= used;
      left -= used;
      if (!left) break;
    }
    if (left) batches.push({ qty: -left, expiry: portion.expiry, cost: portion.cost });
    this.stock.set(portion.itemId, batches.filter((b) => b.qty !== 0));
  }

  quantity(itemId: string): number {
    return (this.stock.get(itemId) ?? []).reduce((sum, b) => sum + b.qty, 0);
  }

  /** Decides which batches leave, without changing anything. Expired stock is only used to write it off. */
  protected plan(wanted: { itemId: string; qty: number }[], opts: { allowNegative: boolean; expired?: boolean }): Portion[] {
    const today = dayOf(this.store.now());
    const totals = new Map<string, number>();
    for (const w of wanted) totals.set(w.itemId, (totals.get(w.itemId) ?? 0) + w.qty);
    const portions: Portion[] = [];
    for (const [itemId, qty] of totals) {
      let left = qty;
      let lastCost = 0;
      for (const b of this.stock.get(itemId) ?? []) {
        lastCost = b.cost;
        if (b.qty <= 0 || (!opts.expired && b.expiry && b.expiry < today)) continue;
        const used = Math.min(left, b.qty);
        if (used) portions.push({ itemId, qty: used, expiry: b.expiry, cost: b.cost });
        left -= used;
      }
      if (left) {
        if (!opts.allowNegative) throw new Error(`الرصيد الصالح من ${this.item(itemId).name} مش كفاية`);
        portions.push({ itemId, qty: left, expiry: '', cost: lastCost });
      }
    }
    return portions;
  }

  protected item(id: string): Item {
    const item = this.items.get(id);
    if (!item) throw new Error('الصنف مش موجود');
    return item;
  }

  saveItem(actor: string, args: { id?: string; name: string; barcode?: string; unit?: string; price: number; min?: number; ingredient?: string }) {
    this.need(actor, 'owner');
    if (args.id) this.item(args.id);
    const id = args.id ?? randomUUID();
    const barcode = String(args.barcode ?? '').trim().slice(0, 40);
    if (barcode && [...this.items.values()].some((i) => i.barcode === barcode && i.id !== id)) throw new Error('الباركود ده لصنف تاني');
    this.emit('item.saved', {
      id, barcode, name: text(args.name, 'اسم الصنف'), unit: String(args.unit || 'قطعة').slice(0, 20),
      price: money(args.price, 'سعر البيع'), min: money(args.min ?? 0, 'حد النواقص'), ingredient: String(args.ingredient ?? '').trim().slice(0, 80),
    }, actor);
    return id;
  }

  /** Rows from Excel: name, barcode, unit, sale price, cost, quantity, expiry, ingredient. */
  importItems(actor: string, args: { rows: string[][] }) {
    this.need(actor, 'owner');
    if (!Array.isArray(args.rows) || args.rows.length > 3000) throw new Error('الصق لحد 3000 صف في المرة');
    let added = 0;
    const errors: string[] = [];
    args.rows.forEach((r, i) => {
      const [name, barcode, unit, price, cost, qty, expiry, ingredient] = r.map((c) => String(c ?? '').trim());
      try {
        if (expiry && !isDate(expiry)) throw new Error('الصلاحية بالشكل 2027-12-31');
        const amount = qty ? count(Number(qty)) : 0;
        const costPiasters = money(Math.round(Number(cost || 0) * 100), 'التكلفة');
        const id = this.saveItem(actor, { name, barcode, unit, price: Math.round(Number(price) * 100), ingredient });
        if (amount) this.receive(actor, { itemId: id, qty: amount, cost: costPiasters, expiry: expiry || undefined, opening: true });
        added += 1;
      } catch (err) {
        errors.push(`صف ${i + 1}: ${(err as Error).message}`);
      }
    });
    return { added, errors };
  }

  protected checkExpiry(_itemId: string, _expiry: string, _opening: boolean) {}

  /** `opening` is stock already on the shelf when the system starts; `paid` takes the money from the drawer. */
  receive(actor: string, args: { itemId: string; qty: number; cost: number; expiry?: string; supplier?: string; paid?: boolean; opening?: boolean }) {
    this.need(actor);
    this.item(args.itemId);
    const expiry = String(args.expiry ?? '');
    if (expiry && !isDate(expiry)) throw new Error('تاريخ الصلاحية غير صحيح');
    this.checkExpiry(args.itemId, expiry, !!args.opening);
    const shiftId = args.paid ? this.activeShift().id : undefined;
    this.emit('stock.received', { itemId: args.itemId, qty: count(args.qty), cost: money(args.cost, 'سعر الشراء'), expiry, supplier: String(args.supplier ?? '').trim().slice(0, 60), shiftId }, actor);
  }

  /** Stock that leaves without a sale: issued to a site, damaged or expired. */
  issue(actor: string, args: { itemId: string; qty: number; why: string }) {
    this.need(actor);
    this.item(args.itemId);
    const why = text(args.why, 'السبب');
    const portions = this.plan([{ itemId: args.itemId, qty: count(args.qty) }], { allowNegative: false, expired: true });
    this.emit('stock.removed', { itemId: args.itemId, qty: args.qty, portions, why: 'صرف: ' + why }, actor);
  }

  recount(actor: string, args: { itemId: string; counted: number }) {
    this.need(actor, 'owner');
    this.item(args.itemId);
    const counted = money(args.counted, 'العدد');
    const diff = counted - this.quantity(args.itemId);
    if (diff > 0) {
      const cost = (this.stock.get(args.itemId) ?? []).at(-1)?.cost ?? 0;
      this.emit('stock.received', { itemId: args.itemId, qty: diff, cost, expiry: '', supplier: 'تسوية جرد' }, actor);
    } else if (diff < 0) {
      const portions = this.plan([{ itemId: args.itemId, qty: -diff }], { allowNegative: false, expired: true });
      this.emit('stock.removed', { itemId: args.itemId, qty: -diff, portions, why: 'عجز جرد' }, actor);
    }
    return diff;
  }

  /** What leaves stock for one sold line. A restaurant overrides this with recipes. */
  protected consumption(line: { itemId: string; qty: number }): { itemId: string; qty: number }[] {
    return [line];
  }
  protected priced(itemId: string): { name: string; price: number } {
    return this.item(itemId);
  }

  sell(actor: string, args: { lines: { itemId: string; qty: number }[]; discount?: number; customer?: string; credit?: boolean }) {
    this.need(actor);
    if (!Array.isArray(args.lines) || !args.lines.length || args.lines.length > 100) throw new Error('الفاتورة فاضية');
    const lines: Line[] = args.lines.map((l) => {
      const { name, price } = this.priced(l.itemId);
      return { itemId: l.itemId, name, price, qty: count(l.qty) };
    });
    return this.bill(actor, lines, args);
  }

  /** Records a sale. The prices in `lines` come from the server, never from the screen. */
  protected bill(actor: string, lines: Line[], args: { discount?: number; customer?: string; credit?: boolean; orderId?: string }) {
    this.need(actor);
    const shift = this.activeShift();
    const gross = lines.reduce((sum, l) => sum + l.price * l.qty, 0);
    const discount = money(args.discount ?? 0, 'الخصم');
    if (discount > gross) throw new Error('الخصم أكبر من الفاتورة');
    if (this.users.get(actor)!.role !== 'owner' && discount * 100 > gross * this.settings.maxCashierDiscountPercent) throw new Error('الخصم ده محتاج صاحب المحل');
    const customer = String(args.customer ?? '').trim().slice(0, 60);
    if (args.credit && !customer) throw new Error('اسم العميل مطلوب للآجل');
    const portions = this.plan(lines.flatMap((l) => this.consumption(l)), { allowNegative: this.settings.allowNegative });
    const cost = portions.reduce((sum, p) => sum + p.qty * p.cost, 0);
    const sale = { id: randomUUID(), lines, discount, total: gross - discount, cost, customer, credit: !!args.credit, portions, orderId: args.orderId };
    this.emit('sale.made', { shiftId: shift.id, sale }, actor);
    return { id: sale.id, total: sale.total, lines: lines.map((l) => [`${l.name} × ${l.qty}`, l.price * l.qty]) };
  }

  returnSale(actor: string, args: { saleId: string }) {
    this.need(actor, 'owner');
    const shift = this.activeShift();
    const sale = this.sales.get(args.saleId);
    if (!sale) throw new Error('الفاتورة مش موجودة');
    if (sale.returned) throw new Error('الفاتورة مرتجعة بالفعل');
    this.emit('sale.returned', { saleId: sale.id, shiftId: shift.id }, actor);
  }

  collect(actor: string, args: { customer: string; amount: number }) {
    this.need(actor);
    const shift = this.activeShift();
    const amount = count(args.amount, 'المبلغ');
    if (amount > (this.debts.get(args.customer) ?? 0)) throw new Error('المبلغ أكبر من اللي على العميل');
    this.emit('debt.collected', { customer: args.customer, amount, shiftId: shift.id }, actor);
  }

  saveSettings(actor: string, args: Record<string, unknown>) {
    this.need(actor, 'owner');
    this.emit('settings.saved', mergeSettings(args, this.settings, this.defaultSettings()), actor);
  }

  protected describe(item: Item) {
    const batches = this.stock.get(item.id) ?? [];
    return { ...item, qty: this.quantity(item.id), expiry: batches.find((b) => b.qty > 0 && b.expiry)?.expiry ?? '' };
  }

  findItems(actor: string, args: { q?: string }) {
    this.need(actor);
    const q = String(args.q ?? '').trim().toLowerCase();
    const all = [...this.items.values()];
    const exact = all.filter((i) => q && i.barcode === q);
    return (exact.length ? exact : all.filter((i) => !q || i.name.toLowerCase().includes(q) || i.ingredient.toLowerCase().includes(q)))
      .slice(0, 40)
      .map((i) => this.describe(i));
  }

  alerts(actor: string) {
    this.need(actor);
    const today = dayOf(this.store.now());
    const soon = dayOf(this.store.now() + this.settings.expiryWarningDays * 86_400_000);
    return {
      low: [...this.items.values()].filter((i) => i.min > 0 && this.quantity(i.id) <= i.min).map((i) => ({ name: i.name, qty: this.quantity(i.id), min: i.min, unit: i.unit })),
      expiring: [...this.items.values()].flatMap((i) =>
        (this.stock.get(i.id) ?? []).filter((b) => b.qty > 0 && b.expiry && b.expiry <= soon)
          .map((b) => ({ name: i.name, qty: b.qty, expiry: b.expiry, expired: b.expiry < today }))),
    };
  }

  report(actor: string, args: { from?: string; to?: string }) {
    this.need(actor, 'owner');
    const today = dayOf(this.store.now());
    const from = args.from || today;
    const to = args.to || today;
    const inRange = [...this.sales.values()].filter((s) => !s.returned && dayOf(s.at) >= from && dayOf(s.at) <= to);
    const total = inRange.reduce((sum, s) => sum + s.total, 0);
    const cost = inRange.reduce((sum, s) => sum + s.cost, 0);
    const byItem = new Map<string, number>();
    for (const s of inRange) for (const l of s.lines) byItem.set(l.name, (byItem.get(l.name) ?? 0) + l.qty);
    const stockValue = [...this.stock.values()].flat().reduce((sum, b) => sum + Math.max(0, b.qty) * b.cost, 0);
    return { from, to, invoices: inRange.length, total, cost, profit: total - cost, stockValue, top: [...byItem].sort((a, b) => b[1] - a[1]).slice(0, 10) };
  }

  /** Latest sales for reprinting or returning, and latest stock movements. */
  history(actor: string) {
    this.need(actor);
    return {
      sales: [...this.sales.values()].slice(-15).reverse().map((s) => ({ id: s.id, total: s.total, customer: s.customer, credit: s.credit, returned: !!s.returned, lines: s.lines.map((l) => [`${l.name} × ${l.qty}`, l.price * l.qty]) })),
      moves: this.log.slice(-30).reverse().map((m) => ({ ...m, name: this.items.get(m.itemId)?.name ?? '' })),
    };
  }

  customers(actor: string) {
    this.need(actor);
    return [...this.debts].filter(([, owed]) => owed !== 0).map(([name, owed]) => ({ name, owed }));
  }

  summary(): [string, string][] {
    const today = dayOf(this.store.now());
    const sales = [...this.sales.values()].filter((s) => !s.returned && dayOf(s.at) === today);
    const owed = [...this.debts.values()].reduce((a, b) => a + b, 0);
    return [['مبيعات النهارده', pounds(sales.reduce((a, s) => a + s.total, 0))], ['عدد الفواتير', String(sales.length)], ['آجل على العملاء', pounds(owed)],
      ['أصناف ناقصة', String([...this.items.values()].filter((i) => i.min > 0 && this.quantity(i.id) <= i.min).length)]];
  }

  view(actor: string) {
    return { ...this.baseView(actor), settings: this.settings, version: this.store.count() };
  }
}
