// Copies of the database. VACUUM INTO gives a consistent copy while the shop keeps working.
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { EventStore } from './events.ts';

export function backup(store: EventStore, dir: string, name: string, keep = 30): string {
  mkdirSync(dir, { recursive: true });
  const stamp = new Date(store.now()).toISOString().replace(/[:.]/g, '-');
  const file = join(dir, `${name}-${stamp}.db`);
  store.db.prepare('VACUUM INTO ?').run(file);
  const old = readdirSync(dir).filter((f) => f.startsWith(name + '-') && f.endsWith('.db')).sort().slice(0, -keep);
  for (const f of old) rmSync(join(dir, f));
  return file;
}
