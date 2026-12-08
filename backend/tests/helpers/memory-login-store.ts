import { CounterState, LoginAttemptStore } from '../../src/services/login-rate-limit.service';

// The store of the limiter in memory: the same shape the Redis store has,
// with real TTLs (the clock of the process), so a case can let a window
// expire without waiting for Redis.
interface Entry {
  count: number;
  expiresAt: number;
}

export class MemoryLoginAttemptStore implements LoginAttemptStore {
  readonly entries = new Map<string, Entry>();
  readonly notices = new Map<string, number>();

  async read(keys: string[]): Promise<CounterState[]> {
    const now = Date.now();
    return keys.map((key) => {
      const entry = this.entries.get(key);
      if (!entry) return { count: 0, ttlMs: 0 };
      const ttlMs = entry.expiresAt - now;
      if (ttlMs <= 0) {
        this.entries.delete(key);
        return { count: 0, ttlMs: 0 };
      }
      return { count: entry.count, ttlMs };
    });
  }

  // The window of a key is fixed: the first failure opens it and the later
  // ones do not move its end.
  async addFailure(entries: { key: string; windowMs: number }[]): Promise<void> {
    const now = Date.now();
    for (const entry of entries) {
      const current = this.entries.get(entry.key);
      if (current && current.expiresAt > now) current.count += 1;
      else this.entries.set(entry.key, { count: 1, expiresAt: now + entry.windowMs });
    }
  }

  async clear(key: string): Promise<void> {
    this.entries.delete(key);
  }

  async claimNotice(key: string, ttlMs: number): Promise<boolean> {
    const now = Date.now();
    const expiry = this.notices.get(key);
    if (expiry !== undefined && expiry > now) return false;
    this.notices.set(key, now + ttlMs);
    return true;
  }
}

// The store that fails on one operation: the limiter has to let the login
// through when the store is down.
export type FailingOperation = 'read' | 'addFailure' | 'clear' | 'claimNotice';

export class FailingLoginAttemptStore extends MemoryLoginAttemptStore {
  constructor(private readonly failOn: FailingOperation) {
    super();
  }

  override async read(keys: string[]): Promise<CounterState[]> {
    if (this.failOn === 'read') throw new Error('the store is down');
    return super.read(keys);
  }

  override async addFailure(entries: { key: string; windowMs: number }[]): Promise<void> {
    if (this.failOn === 'addFailure') throw new Error('the store is down');
    return super.addFailure(entries);
  }

  override async clear(key: string): Promise<void> {
    if (this.failOn === 'clear') throw new Error('the store is down');
    return super.clear(key);
  }

  override async claimNotice(key: string, ttlMs: number): Promise<boolean> {
    if (this.failOn === 'claimNotice') throw new Error('the store is down');
    return super.claimNotice(key, ttlMs);
  }
}
