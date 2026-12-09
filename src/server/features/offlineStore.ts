/**
 * Запись офлайн-агрегатов в PostgreSQL.
 * Consumer накапливает изменения в буфере и сбрасывает их микробатчами,
 * чтобы не делать по одному UPDATE на каждое событие.
 */
import { query } from '../db.ts';
import type { ItemFeatures, UserFeatures } from './onlineStore.ts';

export class OfflineWriter {
  private users = new Map<string, UserFeatures>();
  private items = new Map<string, ItemFeatures>();
  private lastFlushMs = Date.now();

  recordUser(user: UserFeatures): void {
    this.users.set(user.userId, user);
  }

  recordItem(item: ItemFeatures): void {
    this.items.set(item.itemId, item);
  }

  get pending(): number {
    return this.users.size + this.items.size;
  }

  get sinceFlushMs(): number {
    return Date.now() - this.lastFlushMs;
  }

  async flush(force = false): Promise<void> {
    if (!force && this.pending === 0) return;
    if (!force && this.sinceFlushMs < 700) return;

    const users = [...this.users.values()];
    const items = [...this.items.values()];
    this.users.clear();
    this.items.clear();
    this.lastFlushMs = Date.now();

    if (users.length > 0) {
      const values: string[] = [];
      const params: unknown[] = [];
      users.forEach((u, i) => {
        const b = i * 3;
        values.push(`($${b + 1}, now(), $${b + 2}, $${b + 3}::jsonb)`);
        const topCats = Object.entries(u.cats)
          .sort((a, b2) => b2[1] - a[1])
          .slice(0, 6)
          .map(([category, weight]) => ({ category, weight: Number(weight.toFixed(3)) }));
        params.push(
          u.userId,
          u.views + u.clicks + u.carts + u.likes,
          JSON.stringify({
            views: u.views,
            clicks: u.clicks,
            carts: u.carts,
            likes: u.likes,
            recent: u.recent.slice(0, 10),
            topCategories: topCats,
            lastSeen: new Date(u.lastSeenMs).toISOString(),
          }),
        );
      });
      await query(
        `INSERT INTO user_features (user_id, updated_at, events, payload)
         VALUES ${values.join(',')}
         ON CONFLICT (user_id) DO UPDATE SET
           updated_at = EXCLUDED.updated_at,
           events = EXCLUDED.events,
           payload = EXCLUDED.payload`,
        params,
      );
    }

    if (items.length > 0) {
      const values: string[] = [];
      const params: unknown[] = [];
      items.forEach((it, i) => {
        const b = i * 7;
        values.push(`($${b + 1}, now(), $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7})`);
        const ctr = it.views > 0 ? (it.clicks + it.carts) / it.views : 0;
        params.push(it.itemId, it.views, it.clicks, it.carts, it.likes,
          Number(it.pop.toFixed(4)), Number(Math.min(ctr, 1).toFixed(4)));
      });
      await query(
        `INSERT INTO item_stats (item_id, updated_at, views, clicks, carts, likes, ema_pop, ctr)
         VALUES ${values.join(',')}
         ON CONFLICT (item_id) DO UPDATE SET
           updated_at = EXCLUDED.updated_at,
           views = EXCLUDED.views,
           clicks = EXCLUDED.clicks,
           carts = EXCLUDED.carts,
           likes = EXCLUDED.likes,
           ema_pop = EXCLUDED.ema_pop,
           ctr = EXCLUDED.ctr`,
        params,
      );
    }
  }
}

export const offlineWriter = new OfflineWriter();
