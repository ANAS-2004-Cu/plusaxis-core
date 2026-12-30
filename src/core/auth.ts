import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export type Role = 'owner' | 'cashier';
export type User = { name: string; role: Role; salt: string; pinHash: string };

export function hashPin(pin: string, salt = randomBytes(16).toString('hex')) {
  return { salt, pinHash: scryptSync(pin, salt, 32).toString('hex') };
}

export function checkPin(user: User, pin: string): boolean {
  const { pinHash } = hashPin(pin, user.salt);
  return timingSafeEqual(Buffer.from(pinHash, 'hex'), Buffer.from(user.pinHash, 'hex'));
}

const MAX_TRIES = 5;
const LOCK_MS = 60_000;

export class Sessions {
  private tokens = new Map<string, { name: string; seen: number }>();
  private fails = new Map<string, { count: number; until: number }>();

  login(user: User | undefined, name: string, pin: string, now = Date.now()): string {
    const f = this.fails.get(name) ?? { count: 0, until: 0 };
    if (now < f.until) throw new Error('محاولات كتير. استنى دقيقة.');
    if (!user || !checkPin(user, pin)) {
      f.count += 1;
      if (f.count >= MAX_TRIES) Object.assign(f, { count: 0, until: now + LOCK_MS });
      this.fails.set(name, f);
      throw new Error('الاسم أو الرقم السري غلط');
    }
    this.fails.delete(name);
    const token = randomBytes(24).toString('hex');
    this.tokens.set(token, { name: user.name, seen: now });
    return token;
  }

  /** A login stays valid while the device is in use and expires after 12 idle hours. */
  who(token: string | undefined, now = Date.now()): string | undefined {
    const session = token ? this.tokens.get(token) : undefined;
    if (!session) return undefined;
    if (now - session.seen > 12 * 3_600_000) {
      this.tokens.delete(token!);
      return undefined;
    }
    session.seen = now;
    return session.name;
  }

  logout(token: string | undefined) {
    if (token) this.tokens.delete(token);
  }
}
