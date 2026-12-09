/**
 * Наполнение базы: каталог, пользователи и синтетическая история взаимодействий.
 * История нужна, чтобы offline-модель и feature store стартовали не с нуля.
 */
import { PROTECTED_SEED } from './config.ts';
import { many, one, query } from './db.ts';
import { redis } from './redis.ts';
import { buildCatalog, buildUsers, EVENT_WEIGHTS } from './seedData.ts';
import { makeRng, pick } from './rng.ts';
import type { EventType } from '../../shared/types.ts';

const HISTORY_EVENTS = 2_600;

function eventType(rng: () => number): EventType {
  const r = rng();
  if (r < 0.7) return 'view';
  if (r < 0.9) return 'click';
  if (r < 0.97) return 'cart';
  return 'like';
}

export async function isSeeded(): Promise<boolean> {
  const row = await one<{ count: string }>('SELECT count(*)::text AS count FROM items');
  return Number(row?.count ?? 0) > 0;
}

export async function seedAll(): Promise<{ users: number; items: number; events: number }> {
  const items = buildCatalog(PROTECTED_SEED);
  const users = buildUsers(PROTECTED_SEED);

  // Каталог и пользователи — пакетная вставка.
  for (const item of items) {
    await query(
      `INSERT INTO items (id, title, category, category_name, brand, price, emoji, tags, color)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)
       ON CONFLICT (id) DO NOTHING`,
      [item.id, item.title, item.category, item.categoryName, item.brand,
        item.price, item.emoji, JSON.stringify(item.tags), item.color],
    );
  }

  for (const user of users) {
    await query(
      `INSERT INTO users (id, name, segment, avatar) VALUES ($1,$2,$3,$4)
       ON CONFLICT (id) DO NOTHING`,
      [user.id, user.name, user.segment, user.avatar],
    );
  }

  // Синтетическая история: у каждого пользователя свой «вкус».
  const rng = makeRng(PROTECTED_SEED ^ 0x51ed270b);
  const byCategory = new Map<string, string[]>();
  for (const item of items) {
    const list = byCategory.get(item.category) ?? [];
    list.push(item.id);
    byCategory.set(item.category, list);
  }
  const categoryIds = [...byCategory.keys()];
  const now = Date.now();
  const windowMs = 7 * 24 * 60 * 60 * 1000;

  const rows: Array<{ ts: number; userId: string; itemId: string; type: string; source: string }> = [];

  for (const user of users) {
    const perUser = 70 + Math.floor(rng() * 60);
    for (let i = 0; i < perUser; i += 1) {
      const usePreferred = rng() < 0.68;
      const category = usePreferred ? pick(rng, user.preferred) : pick(rng, categoryIds);
      const pool = byCategory.get(category) ?? [];
      if (pool.length === 0) continue;
      const itemId = pick(rng, pool);
      rows.push({
        ts: now - Math.floor(rng() * windowMs),
        userId: user.id,
        itemId,
        type: eventType(rng),
        source: 'seed',
      });
    }
  }

  rows.sort((a, b) => a.ts - b.ts);

  const chunkSize = 500;
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize);
    const values: string[] = [];
    const params: unknown[] = [];
    chunk.forEach((row, idx) => {
      const base = idx * 5;
      values.push(`(to_timestamp($${base + 1} / 1000.0), $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5})`);
      params.push(row.ts, row.userId, row.itemId, row.type, row.source);
    });
    await query(
      `INSERT INTO events (ts, user_id, item_id, type, source) VALUES ${values.join(',')}`,
      params,
    );
  }

  // Офлайн-агрегаты по товарам формируются из истории.
  await query(`
    INSERT INTO item_stats (item_id, views, clicks, carts, likes, ema_pop, ctr)
    SELECT item_id,
           count(*) FILTER (WHERE type = 'view')::bigint,
           count(*) FILTER (WHERE type = 'click')::bigint,
           count(*) FILTER (WHERE type = 'cart')::bigint,
           count(*) FILTER (WHERE type = 'like')::bigint,
           sum(CASE type WHEN 'view' THEN 0.3 WHEN 'click' THEN 1
                         WHEN 'cart' THEN 2.5 ELSE 1.8 END)::real,
           CASE WHEN count(*) FILTER (WHERE type = 'view') > 0
                THEN count(*) FILTER (WHERE type IN ('click','cart'))::real
                     / count(*) FILTER (WHERE type = 'view')::real
                ELSE 0 END
    FROM events GROUP BY item_id
    ON CONFLICT (item_id) DO NOTHING
  `);

  console.log(`[seed] каталог: ${items.length}, пользователей: ${users.length}, событий: ${rows.length}`);
  return { users: users.length, items: items.length, events: rows.length };
}

export async function ensureSeed(): Promise<void> {
  if (await isSeeded()) return;
  await seedAll();
}

/** Полный сброс: очищает Postgres и online-хранилище в Redis. */
export async function resetAll(): Promise<void> {
  await query('TRUNCATE events, impressions, user_features, item_stats, model_state, metrics_samples RESTART IDENTITY');
  await query('TRUNCATE items, users');
  let cursor = '0';
  do {
    const [next, found] = await redis.scan(cursor, 'MATCH', 'u:*', 'COUNT', 500);
    cursor = next;
    if (found.length) await redis.del(...found);
  } while (cursor !== '0');
  cursor = '0';
  do {
    const [next, found] = await redis.scan(cursor, 'MATCH', 'i:*', 'COUNT', 500);
    cursor = next;
    if (found.length) await redis.del(...found);
  } while (cursor !== '0');
  await redis.del('m:version', 'm:combiner', 'm:meta', 'stats:categories');
  await redis.del('recflow:events');
  await seedAll();
}

export { EVENT_WEIGHTS };
