import type { EventStore } from './events.ts';

/** Sends what the cloud has not confirmed yet. Safe to call at any time, online or not. */
export async function pushPending(store: EventStore, cloudUrl: string, token: string): Promise<number> {
  let sent = 0;
  for (;;) {
    const events = store.pending();
    if (events.length === 0) return sent;
    const res = await fetch(new URL('/sync', cloudUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ events }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`sync failed: HTTP ${res.status}`);
    const { accepted } = (await res.json()) as { accepted: string[] };
    if (accepted.length === 0) throw new Error('sync failed: nothing accepted');
    store.markSynced(accepted);
    sent += accepted.length;
  }
}
