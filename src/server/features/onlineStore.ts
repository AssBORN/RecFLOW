/**
 * Online feature store на Redis.
 *
 * Горячие признаки пользователя и товара обновляются потоковым consumer'ом
 * синхронно с обработкой события и доступны рекомендательному сервису
 * за одно обращение к Redis (HGETALL) + локальный TTL-кэш для товаров.
 */
import type { EventType } from '../../../shared/types.ts';
import { config } from '../config.ts';
import { redis } from '../redis.ts';
import { EVENT_WEIGHTS } from '../seedData.ts';

const TAU_CATS_MS = 7 * 24 * 60 * 60 * 1000; // память интересов — 7 дней
const INDEX_USERS = 'idx:users';
const INDEX_ITEMS = 'idx:items';

export interface UserFeatures {
  userId: string;
  cats: Record<string, number>;
  recent: string[];
  views: number;
  clicks: number;
  carts: number;
  likes: number;
  lastSeenMs: number;
}

export interface ItemFeatures {
  itemId: string;
  category: string;
  pop: number;
  popAt: number;
  views: number;
  clicks: number;
  carts: number;
  likes: number;
  lastSeenMs: number;
}

const EVENT_WEIGHT: Record<EventType, number> = {
  view: EVENT_WEIGHTS.view,
  click: EVENT_WEIGHTS.click,
  cart: EVENT_WEIGHTS.cart,
  like: EVENT_WEIGHTS.like,
};

function emptyUser(userId: string): UserFeatures {
  return { userId, cats: {}, recent: [], views: 0, clicks: 0, carts: 0, likes: 0, lastSeenMs: 0 };
}

function emptyItem(itemId: string, category = ''): ItemFeatures {
  return { itemId, category, pop: 0, popAt: 0, views: 0, clicks: 0, carts: 0, likes: 0, lastSeenMs: 0 };
}

function parseUser(userId: string, hash: Record<string, string>): UserFeatures {
  if (!hash || !hash.last) return emptyUser(userId);
  let cats: Record<string, number> = {};
  let recent: string[] = [];
  try {
    cats = hash.cats ? JSON.parse(hash.cats) : {};
    recent = hash.recent ? JSON.parse(hash.recent) : [];
  } catch {
    cats = {};
    recent = [];
  }
  return {
    userId,
    cats,
    recent,
    views: Number(hash.v ?? 0),
    clicks: Number(hash.c ?? 0),
    carts: Number(hash.k ?? 0),
    likes: Number(hash.l ?? 0),
    lastSeenMs: Number(hash.last ?? 0),
  };
}

function parseItem(itemId: string, hash: Record<string, string>): ItemFeatures {
  if (!hash || !hash.popAt) return emptyItem(itemId, hash?.cat ?? '');
  return {
    itemId,
    category: hash.cat ?? '',
    pop: Number(hash.pop ?? 0),
    popAt: Number(hash.popAt ?? 0),
    views: Number(hash.v ?? 0),
    clicks: Number(hash.c ?? 0),
    carts: Number(hash.k ?? 0),
    likes: Number(hash.l ?? 0),
    lastSeenMs: Number(hash.last ?? 0),
  };
}

/** Затухание по экспоненте: значение «стареет» вдвое за halfLife. */
export function decay(value: number, ageMs: number, tauMs: number): number {
  if (value <= 0) return 0;
  return value * Math.exp(-Math.max(0, ageMs) / tauMs);
}

export class OnlineFeatureStore {
  private itemCache = new Map<string, { data: ItemFeatures; at: number }>();
  private hits = 0;
  private misses = 0;

  async getUser(userId: string): Promise<UserFeatures> {
    const hash = await redis.hgetall(`u:${userId}`);
    if (!hash || !hash.last) return emptyUser(userId);
    return parseUser(userId, hash);
  }

  /** Пакетное чтение признаков товаров: Redis pipeline + TTL-кэш. */
  async getItems(itemIds: string[]): Promise<Map<string, ItemFeatures>> {
    const result = new Map<string, ItemFeatures>();
    const missing: string[] = [];
    const now = Date.now();

    for (const id of itemIds) {
      const cached = this.itemCache.get(id);
      if (cached && now - cached.at < config.itemCacheTtlMs) {
        result.set(id, cached.data);
        this.hits += 1;
      } else {
        missing.push(id);
      }
    }

    if (missing.length > 0) {
      this.misses += missing.length;
      const pipeline = redis.pipeline();
      for (const id of missing) pipeline.hgetall(`i:${id}`);
      const replies = await pipeline.exec();
      missing.forEach((id, index) => {
        const reply = replies?.[index];
        const hash = (reply && reply[0] === null ? reply[1] : {}) as Record<string, string>;
        const data = parseItem(id, hash ?? {});
        result.set(id, data);
        this.itemCache.set(id, { data, at: now });
      });
    }

    return result;
  }

  cacheItem(item: ItemFeatures): void {
    this.itemCache.set(item.itemId, { data: item, at: Date.now() });
  }

  /**
   * Применяет событие к online-хранилищу.
   * Возвращает обновлённые признаки — их же использует онлайн-обучение.
   */
  async applyEvent(
    userId: string,
    itemId: string,
    type: EventType,
    category: string,
    timestampMs = Date.now(),
  ): Promise<{ user: UserFeatures; item: ItemFeatures }> {
    const [userHash, itemHash] = await Promise.all([
      redis.hgetall(`u:${userId}`),
      redis.hgetall(`i:${itemId}`),
    ]);

    const user = parseUser(userId, userHash);
    const item = parseItem(itemId, itemHash);
    const weight = EVENT_WEIGHT[type] ?? 0.5;

    // --- признаки пользователя ---
    const userAge = user.lastSeenMs ? timestampMs - user.lastSeenMs : 0;
    const decayedCats: Record<string, number> = {};
    for (const [cat, value] of Object.entries(user.cats)) {
      const next = decay(value, userAge, TAU_CATS_MS);
      if (next > 0.001) decayedCats[cat] = next;
    }
    decayedCats[category] = (decayedCats[category] ?? 0) + weight;

    const recent = [itemId, ...user.recent.filter((id) => id !== itemId)].slice(0, 24);
    const updatedUser: UserFeatures = {
      userId,
      cats: decayedCats,
      recent,
      views: user.views + (type === 'view' ? 1 : 0),
      clicks: user.clicks + (type === 'click' ? 1 : 0),
      carts: user.carts + (type === 'cart' ? 1 : 0),
      likes: user.likes + (type === 'like' ? 1 : 0),
      lastSeenMs: timestampMs,
    };

    // --- признаки товара: EMA популярности с временным затуханием ---
    const halfLifeMs = config.popHalfLifeH * 60 * 60 * 1000;
    const itemAge = item.popAt ? timestampMs - item.popAt : 0;
    const pop = decay(item.pop, itemAge, halfLifeMs) + weight;
    const updatedItem: ItemFeatures = {
      itemId,
      category: category || item.category,
      pop,
      popAt: timestampMs,
      views: item.views + (type === 'view' ? 1 : 0),
      clicks: item.clicks + (type === 'click' ? 1 : 0),
      carts: item.carts + (type === 'cart' ? 1 : 0),
      likes: item.likes + (type === 'like' ? 1 : 0),
      lastSeenMs: timestampMs,
    };

    // --- запись обратно в Redis (write-through) ---
    const pipe = redis.pipeline();
    pipe.hset(`u:${userId}`, {
      cats: JSON.stringify(updatedUser.cats),
      recent: JSON.stringify(updatedUser.recent),
      v: updatedUser.views,
      c: updatedUser.clicks,
      k: updatedUser.carts,
      l: updatedUser.likes,
      last: updatedUser.lastSeenMs,
    });
    pipe.expire(`u:${userId}`, config.userTtlSec);
    pipe.sadd(INDEX_USERS, userId);
    pipe.hset(`i:${itemId}`, {
      cat: updatedItem.category,
      pop: updatedItem.pop,
      popAt: updatedItem.popAt,
      v: updatedItem.views,
      c: updatedItem.clicks,
      k: updatedItem.carts,
      l: updatedItem.likes,
      last: updatedItem.lastSeenMs,
    });
    pipe.sadd(INDEX_ITEMS, itemId);
    pipe.hincrby('stats:categories', category, 1);
    pipe.hincrby('stats:events', type, 1);
    await pipe.exec();

    this.cacheItem(updatedItem);
    return { user: updatedUser, item: updatedItem };
  }

  async bumpModelVersion(): Promise<number> {
    return redis.incr('m:version');
  }

  async modelVersion(): Promise<number> {
    return Number((await redis.get('m:version')) ?? 0);
  }

  async size(): Promise<{ users: number; items: number }> {
    const [users, items] = await Promise.all([
      redis.scard(INDEX_USERS),
      redis.scard(INDEX_ITEMS),
    ]);
    return { users, items };
  }

  async categoryEventCounts(): Promise<Record<string, number>> {
    const raw = await redis.hgetall('stats:categories');
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(raw)) out[key] = Number(value);
    return out;
  }

  stats(): { hits: number; misses: number; hitRate: number } {
    const total = this.hits + this.misses;
    return {
      hits: this.hits,
      misses: this.misses,
      hitRate: total ? this.hits / total : 0,
    };
  }

  clearCache(): void {
    this.itemCache.clear();
  }
}

export const onlineStore = new OnlineFeatureStore();
