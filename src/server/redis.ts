/** Клиенты Redis: online feature store, поток событий и блокирующее чтение. */
import { Redis } from 'ioredis';
import { config } from './config.ts';

/** Основное соединение: признаки, счётчики, XADD. */
export const redis = new Redis(config.redisUrl, {
  maxRetriesPerRequest: 3,
  enableAutoPipelining: true,
});

/**
 * Отдельное соединение для блокирующего XREADGROUP.
 * Иначе BLOCK задерживает все остальные команды в общей очереди соединения.
 */
export const redisStream = new Redis(config.redisUrl, {
  maxRetriesPerRequest: 3,
  enableAutoPipelining: false,
});

redis.on('error', (err) => console.error('[redis] ошибка:', err.message));
redisStream.on('error', (err) => console.error('[redis:stream] ошибка:', err.message));

export async function redisHealthy(): Promise<boolean> {
  try {
    const pong = await redis.ping();
    return pong === 'PONG';
  } catch {
    return false;
  }
}

/** Ключи online feature store. */
export const keys = {
  user: (userId: string) => `u:${userId}`,
  item: (itemId: string) => `i:${itemId}`,
  version: 'm:version',
  combiner: 'm:combiner',
  meta: 'm:meta',
  categoryStats: 'stats:categories',
};
