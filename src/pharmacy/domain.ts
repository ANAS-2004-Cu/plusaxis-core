// Pharmacies: every received medicine carries an expiry date, and alternatives share an active ingredient.
import type { EventStore } from '../core/events.ts';
import { Retail } from '../core/retail.ts';

export class Pharmacy extends Retail {
  commands = [...this.coreCommands, ...this.retailCommands] as const;
  queries = [...this.retailQueries, 'substitutes'] as const;

  constructor(store: EventStore) {
    super(store);
    this.load();
  }

  protected checkExpiry(itemId: string, expiry: string) {
    if (this.item(itemId).ingredient && !expiry) throw new Error('الدوا لازم يتسجل بتاريخ صلاحية');
  }

  substitutes(actor: string, args: { itemId: string }) {
    this.need(actor);
    const item = this.item(args.itemId);
    const key = item.ingredient.toLowerCase();
    if (!key) return [];
    return [...this.items.values()]
      .filter((i) => i.id !== item.id && i.ingredient.toLowerCase() === key)
      .map((i) => this.describe(i))
      .sort((a, b) => Number(b.qty > 0) - Number(a.qty > 0) || a.price - b.price);
  }
}
