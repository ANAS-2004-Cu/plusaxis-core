// Everything that happens is an event that is added and never edited.
// Screens are computed from events, and sync only has to copy missing events.
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

export type Event = {
  id: string;
  siteId: string;
  deviceId: string;
  seq: number;
  at: number;
  actor: string;
  type: string;
  payload: Record<string, any>;
};

export class ClockError extends Error {}

// Small drifts happen when Windows corrects its time; a bigger jump back is refused.
const CLOCK_TOLERANCE_MS = 2 * 60_000;

export class EventStore {
  db: DatabaseSync;
  siteId: string;
  deviceId: string;
  now: () => number;

  constructor(path: string, opts: { siteId: string; deviceId: string; now?: () => number }) {
    this.siteId = opts.siteId;
    this.deviceId = opts.deviceId;
    this.now = opts.now ?? Date.now;
    this.db = new DatabaseSync(path);
    // synchronous=FULL: a payment that was confirmed must survive a power cut.
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS events (
        n INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        site_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        at INTEGER NOT NULL,
        actor TEXT NOT NULL,
        type TEXT NOT NULL,
        payload TEXT NOT NULL,
        synced INTEGER NOT NULL DEFAULT 0
      );
    `);
  }

  append(type: string, payload: Event['payload'], actor: string): Event {
    const last = this.db
      .prepare('SELECT seq, at FROM events WHERE site_id = ? AND device_id = ? ORDER BY seq DESC LIMIT 1')
      .get(this.siteId, this.deviceId) as { seq: number; at: number } | undefined;
    const at = this.now();
    if (last && at < last.at - CLOCK_TOLERANCE_MS) {
      throw new ClockError('ساعة الجهاز متأخرة عن آخر عملية متسجلة. اظبط الساعة الأول.');
    }
    const event: Event = {
      id: randomUUID(),
      siteId: this.siteId,
      deviceId: this.deviceId,
      seq: (last?.seq ?? 0) + 1,
      at: last ? Math.max(at, last.at) : at,
      actor,
      type,
      payload,
    };
    this.insert(event, 0);
    return event;
  }

  /** Stores events coming from another device. Receiving the same event twice is harmless. */
  ingest(events: Event[]): void {
    this.db.exec('BEGIN');
    try {
      for (const e of events) this.insert(e, 1);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  private insert(e: Event, synced: number): void {
    this.db
      .prepare(
        `INSERT INTO events (id, site_id, device_id, seq, at, actor, type, payload, synced)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
      )
      .run(e.id, e.siteId, e.deviceId, e.seq, e.at, e.actor, e.type, JSON.stringify(e.payload), synced);
  }

  count(): number {
    return (this.db.prepare('SELECT count(*) AS n FROM events').get() as { n: number }).n;
  }

  all(): Event[] {
    return this.db.prepare('SELECT * FROM events ORDER BY n').all().map(toEvent);
  }

  pending(limit = 200): Event[] {
    return this.db.prepare('SELECT * FROM events WHERE synced = 0 ORDER BY n LIMIT ?').all(limit).map(toEvent);
  }

  pendingCount(): number {
    return (this.db.prepare('SELECT COUNT(*) AS c FROM events WHERE synced = 0').get() as { c: number }).c;
  }

  markSynced(ids: string[]): void {
    const stmt = this.db.prepare('UPDATE events SET synced = 1 WHERE id = ?');
    for (const id of ids) stmt.run(id);
  }
}

function toEvent(row: any): Event {
  return {
    id: row.id,
    siteId: row.site_id,
    deviceId: row.device_id,
    seq: row.seq,
    at: row.at,
    actor: row.actor,
    type: row.type,
    payload: JSON.parse(row.payload),
  };
}
