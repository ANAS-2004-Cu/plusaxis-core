// Contracting and engineering offices: bill of quantities, progress invoices (مستخلصات), costs and project status.
import { randomUUID } from 'node:crypto';
import type { Event, EventStore } from '../core/events.ts';
import { Business, mergeSettings, money, text } from '../core/business.ts';
import { dayOf, pounds } from '../core/contact.ts';

// Quantities keep three decimals and are stored in thousandths, so sums are exact.
export type BoqItem = { id: string; code: string; description: string; unit: string; qty: number; price: number };
export type Project = {
  id: string; name: string; client: string; retentionPercent: number; advance: number; advancePercent: number; closed: boolean;
  items: Map<string, BoqItem>;
};
export type ExtractLine = { itemId: string; code: string; description: string; unit: string; price: number; contract: number; previous: number; total: number };
export type Extract = {
  id: string; projectId: string; number: number; day: string; lines: ExtractLine[];
  gross: number; retention: number; advanceBack: number; other: number; otherWhy: string; net: number; approved: boolean;
};
export type Entry = { id: string; projectId: string; day: string; kind: 'cost' | 'payment'; category: string; amount: number; note: string; actor: string; voided?: boolean };
export type ContractingSettings = { shopName: string; retentionPercent: number; advancePercent: number; staffSeesPrices: boolean; allowOverContract: boolean };
const DEFAULTS: ContractingSettings = { shopName: 'مكتب المقاولات', retentionPercent: 5, advancePercent: 0, staffSeesPrices: false, allowOverContract: false };
export const COST_KINDS = ['خامات', 'عمالة', 'مقاولين باطن', 'معدات', 'نقل', 'أخرى'];

const value = (qty: number, price: number) => Math.round((qty * price) / 1000);
const percent = (v: unknown, label: string) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error(`${label} من 0 إلى 100`);
  return n;
};

export class Contracting extends Business {
  projects = new Map<string, Project>();
  extracts = new Map<string, Extract>();
  entries = new Map<string, Entry>();
  settings = DEFAULTS;
  commands = [...this.coreCommands, 'saveProject', 'saveItem', 'importBoq', 'saveExtract', 'approveExtract', 'dropExtract', 'addEntry', 'voidEntry', 'saveSettings'] as const;
  queries = ['project', 'extract'] as const;

  constructor(store: EventStore) {
    super(store);
    this.load();
  }

  protected applyOwn(e: Event) {
    const p = e.payload as any;
    if (e.type === 'project.saved') this.projects.set(p.id, { ...p, items: this.projects.get(p.id)?.items ?? new Map() });
    else if (e.type === 'boq.saved') this.projects.get(p.projectId)!.items.set(p.item.id, p.item);
    else if (e.type === 'extract.saved') this.extracts.set(p.id, { ...p, approved: false });
    else if (e.type === 'extract.approved') this.extracts.get(p.id)!.approved = true;
    else if (e.type === 'extract.dropped') this.extracts.delete(p.id);
    else if (e.type === 'entry.added') this.entries.set(p.id, { ...p, actor: e.actor });
    else if (e.type === 'entry.voided') this.entries.get(p.id)!.voided = true;
    else if (e.type === 'settings.saved') this.settings = { ...DEFAULTS, ...p };
  }

  private find(id: string): Project {
    const p = this.projects.get(id);
    if (!p) throw new Error('المشروع مش موجود');
    return p;
  }
  private sheet(id: string): Extract {
    const x = this.extracts.get(id);
    if (!x) throw new Error('المستخلص مش موجود');
    return x;
  }
  private of(projectId: string) {
    return [...this.extracts.values()].filter((x) => x.projectId === projectId).sort((a, b) => a.number - b.number);
  }

  saveProject(actor: string, args: { id?: string; name: string; client: string; retentionPercent?: number; advance?: number; advancePercent?: number; closed?: boolean }) {
    this.need(actor, 'owner');
    const before = args.id ? this.find(args.id) : undefined;
    const id = before?.id ?? randomUUID();
    this.emit('project.saved', {
      id, name: text(args.name, 'اسم المشروع'), client: text(args.client, 'اسم العميل'),
      retentionPercent: percent(args.retentionPercent ?? before?.retentionPercent ?? this.settings.retentionPercent, 'تأمين الأعمال'),
      advance: money(args.advance ?? before?.advance ?? 0, 'الدفعة المقدمة'),
      advancePercent: percent(args.advancePercent ?? before?.advancePercent ?? this.settings.advancePercent, 'خصم الدفعة المقدمة'),
      closed: args.closed ?? before?.closed ?? false,
    }, actor);
    return id;
  }

  /** qty is in thousandths of the unit; price is in piasters per unit. */
  saveItem(actor: string, args: { projectId: string; id?: string; code?: string; description: string; unit: string; qty: number; price: number }) {
    this.need(actor, 'owner');
    const project = this.find(args.projectId);
    if (args.id && !project.items.has(args.id)) throw new Error('البند مش موجود');
    const description = String(args.description ?? '').trim().slice(0, 300);
    if (!description) throw new Error('وصف البند مطلوب');
    const item: BoqItem = {
      id: args.id ?? randomUUID(), description, code: String(args.code ?? '').trim().slice(0, 20),
      unit: text(args.unit, 'الوحدة'), qty: money(args.qty, 'الكمية'), price: money(args.price, 'سعر الفئة'),
    };
    this.emit('boq.saved', { projectId: project.id, item }, actor);
    return item.id;
  }

  /** Rows from Excel: number, description, unit, quantity, unit price. */
  importBoq(actor: string, args: { projectId: string; rows: string[][] }) {
    this.need(actor, 'owner');
    this.find(args.projectId);
    if (!Array.isArray(args.rows) || args.rows.length > 2000) throw new Error('الصق لحد 2000 صف في المرة');
    let added = 0;
    const errors: string[] = [];
    args.rows.forEach((r, i) => {
      const [code, description, unit, qty, price] = r.map((c) => String(c ?? '').trim());
      try {
        this.saveItem(actor, { projectId: args.projectId, code, description, unit, qty: Math.round(Number(qty) * 1000), price: Math.round(Number(price) * 100) });
        added += 1;
      } catch (err) {
        errors.push(`صف ${i + 1}: ${(err as Error).message}`);
      }
    });
    return { added, errors };
  }

  /** `done` holds the total executed to date for each item, as on a paper extract. */
  saveExtract(actor: string, args: { projectId: string; done: { itemId: string; total: number }[]; other?: number; otherWhy?: string }) {
    this.need(actor);
    const project = this.find(args.projectId);
    const all = this.of(project.id);
    const draft = all.find((x) => !x.approved);
    const approved = all.filter((x) => x.approved);
    const last = approved.at(-1);
    const done = new Map((args.done ?? []).map((d) => [d.itemId, money(d.total, 'الكمية المنفذة')]));
    for (const id of done.keys()) if (!project.items.has(id)) throw new Error('البند مش موجود');
    const lines = [...project.items.values()].map((item) => {
      const previous = last?.lines.find((l) => l.itemId === item.id)?.total ?? 0;
      const total = done.get(item.id) ?? draft?.lines.find((l) => l.itemId === item.id)?.total ?? previous;
      if (total < previous) throw new Error(`${item.description}: المنفذ أقل من المستخلص اللي فات`);
      if (total > item.qty && !this.settings.allowOverContract) throw new Error(`${item.description}: المنفذ أكتر من كمية المقايسة`);
      return { itemId: item.id, code: item.code, description: item.description, unit: item.unit, price: item.price, contract: item.qty, previous, total };
    });
    // Quantities already billed keep the price they were billed at.
    const gross = lines.reduce((sum, l) => sum + value(l.total - l.previous, l.price), 0);
    if (gross <= 0) throw new Error('مفيش أعمال جديدة في المستخلص');
    const retention = Math.round((gross * project.retentionPercent) / 100);
    const recovered = approved.reduce((sum, x) => sum + x.advanceBack, 0);
    const advanceBack = Math.min(Math.round((gross * project.advancePercent) / 100), Math.max(0, project.advance - recovered));
    const other = money(args.other ?? 0, 'الخصومات');
    const net = gross - retention - advanceBack - other;
    if (net < 0) throw new Error('الخصومات أكبر من قيمة الأعمال');
    const id = draft?.id ?? randomUUID();
    this.emit('extract.saved', { id, projectId: project.id, number: approved.length + 1, day: dayOf(this.store.now()), lines, gross, retention, advanceBack, other, otherWhy: String(args.otherWhy ?? '').slice(0, 200), net }, actor);
    return id;
  }

  approveExtract(actor: string, args: { id: string }) {
    this.need(actor, 'owner');
    if (this.sheet(args.id).approved) throw new Error('المستخلص معتمد بالفعل');
    this.emit('extract.approved', { id: args.id }, actor);
  }

  /** Only the newest extract can be removed, because later ones build on it. */
  dropExtract(actor: string, args: { id: string }) {
    this.need(actor, 'owner');
    const x = this.sheet(args.id);
    if (this.of(x.projectId).at(-1)!.id !== x.id) throw new Error('ينفع تلغي آخر مستخلص بس');
    this.emit('extract.dropped', { id: x.id }, actor);
  }

  addEntry(actor: string, args: { projectId: string; kind: 'cost' | 'payment'; category?: string; amount: number; note?: string }) {
    this.need(actor, args.kind === 'payment' ? 'owner' : undefined);
    this.find(args.projectId);
    if (args.kind !== 'cost' && args.kind !== 'payment') throw new Error('نوع غير صحيح');
    const category = args.kind === 'payment' ? 'تحصيل من العميل' : COST_KINDS.includes(args.category!) ? args.category! : 'أخرى';
    const amount = money(args.amount, 'المبلغ');
    this.emit('entry.added', { id: randomUUID(), projectId: args.projectId, day: dayOf(this.store.now()), kind: args.kind, category, amount, note: String(args.note ?? '').slice(0, 200) }, actor);
  }

  voidEntry(actor: string, args: { id: string }) {
    this.need(actor, 'owner');
    const entry = this.entries.get(args.id);
    if (!entry || entry.voided) throw new Error('القيد مش موجود');
    this.emit('entry.voided', { id: args.id }, actor);
  }

  saveSettings(actor: string, args: Record<string, unknown>) {
    this.need(actor, 'owner');
    const next = mergeSettings(args, this.settings, DEFAULTS);
    percent(next.retentionPercent, 'تأمين الأعمال');
    percent(next.advancePercent, 'خصم الدفعة المقدمة');
    this.emit('settings.saved', next, actor);
  }

  private seesPrices(actor: string) {
    return this.users.get(actor)!.role === 'owner' || this.settings.staffSeesPrices;
  }

  private totals(project: Project) {
    const contract = [...project.items.values()].reduce((s, i) => s + value(i.qty, i.price), 0);
    const approved = this.of(project.id).filter((x) => x.approved);
    const executed = approved.reduce((s, x) => s + x.gross, 0);
    const net = approved.reduce((s, x) => s + x.net, 0);
    const mine = [...this.entries.values()].filter((e) => e.projectId === project.id && !e.voided);
    const sum = (kind: string) => mine.filter((e) => e.kind === kind).reduce((s, e) => s + e.amount, 0);
    const cost = sum('cost');
    const paid = sum('payment');
    return {
      contract, executed, cost, paid,
      percent: contract ? Math.round((executed * 100) / contract) : 0,
      // The advance counts as money already received from the client.
      receivable: net - paid,
      retention: approved.reduce((s, x) => s + x.retention, 0),
      profit: executed - cost,
    };
  }

  project(actor: string, args: { id: string }) {
    this.need(actor);
    const p = this.find(args.id);
    const money_ = this.seesPrices(actor);
    return {
      id: p.id, name: p.name, client: p.client, retentionPercent: p.retentionPercent, advance: money_ ? p.advance : 0, advancePercent: p.advancePercent, closed: p.closed,
      items: [...p.items.values()].map((i) => ({ ...i, price: money_ ? i.price : null })),
      extracts: this.of(p.id).map((x) => ({ id: x.id, number: x.number, day: x.day, approved: x.approved, net: money_ ? x.net : null })),
      draft: this.of(p.id).find((x) => !x.approved)?.lines.map((l) => ({ itemId: l.itemId, total: l.total })) ?? [],
      done: this.of(p.id).filter((x) => x.approved).at(-1)?.lines.map((l) => ({ itemId: l.itemId, total: l.total })) ?? [],
      entries: [...this.entries.values()].filter((e) => e.projectId === p.id && !e.voided && (money_ || e.actor === actor)).reverse().slice(0, 50),
      totals: money_ ? this.totals(p) : null,
    };
  }

  extract(actor: string, args: { id: string }) {
    this.need(actor);
    if (!this.seesPrices(actor)) throw new Error('الأسعار لصاحب المكتب بس');
    const x = this.sheet(args.id);
    const p = this.find(x.projectId);
    return { ...x, project: p.name, client: p.client };
  }

  summary(): [string, string][] {
    return [...this.projects.values()].filter((p) => !p.closed).map((p) => {
      const t = this.totals(p);
      return [p.name, `${t.percent}% · مستحق ${pounds(t.receivable)} · ربح ${pounds(t.profit)}`];
    });
  }

  view(actor: string) {
    this.need(actor);
    const money_ = this.seesPrices(actor);
    return {
      ...this.baseView(actor),
      settings: this.settings,
      projects: [...this.projects.values()].map((p) => {
        const t = this.totals(p);
        return { id: p.id, name: p.name, client: p.client, closed: p.closed, percent: t.percent, totals: money_ ? t : null };
      }),
      version: this.store.count(),
    };
  }
}
