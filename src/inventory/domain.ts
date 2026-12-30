// Warehouses and shops: receiving, issuing, selling and stock counts.
import type { EventStore } from '../core/events.ts';
import { Retail } from '../core/retail.ts';

export class Warehouse extends Retail {
  commands = [...this.coreCommands, ...this.retailCommands] as const;
  queries = this.retailQueries;

  constructor(store: EventStore) {
    super(store);
    this.load();
  }
}
