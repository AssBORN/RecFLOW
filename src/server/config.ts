/** Конфигурация сервера. Значения можно переопределить переменными окружения. */

function num(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const config = {
  host: process.env.HOST ?? '0.0.0.0',
  port: num(process.env.PORT, 8787),
  databaseUrl:
    process.env.DATABASE_URL ?? 'postgres://recflow:recflow@localhost:55432/recflow',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:56379',

  // Потоковая обработка
  streamKey: 'recflow:events',
  streamMaxLen: 20_000,
  group: 'recflow-consumers',
  consumer: `worker-${process.pid}`,
  batchSize: num(process.env.CONSUMER_BATCH, 200),
  blockMs: num(process.env.CONSUMER_BLOCK_MS, 400),

  // Модель
  dim: num(process.env.MODEL_DIM, 16),
  lr: Number(process.env.MODEL_LR ?? 0.04),
  reg: 0.002,
  popHalfLifeH: num(process.env.POP_HALF_LIFE_H, 6),

  // Feature store
  userTtlSec: 60 * 60 * 24 * 14,
  itemCacheTtlMs: 1_500,
  impressionWindowMin: 30,
} as const;

export const PROTECTED_SEED = 20241128;
