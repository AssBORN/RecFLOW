/**
 * Слой доступа к PostgreSQL.
 *
 * PostgreSQL используется как offline feature store и журнал событий:
 *  - events          — сырой поток взаимодействий (append-only);
 *  - impressions     — лог показов рекомендаций (для CTR и обратной связи);
 *  - user_features   — офлайн-агрегаты по пользователям;
 *  - item_stats      — офлайн-агрегаты по товарам;
 *  - model_state     — снапшоты параметров моделей;
 *  - metrics_samples — история метрик для графиков.
 */
import pg from 'pg';
import { config } from './config.ts';

const { Pool } = pg;

export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 10,
  idleTimeoutMillis: 30_000,
});

pool.on('error', (err) => {
  console.error('[pg] ошибка пула:', err.message);
});

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<pg.QueryResult<T>> {
  return pool.query<T>(text, params as never[]);
}

export async function one<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T | null> {
  const res = await query<T>(text, params);
  return res.rows[0] ?? null;
}

export async function many<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const res = await query<T>(text, params);
  return res.rows;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  segment     text NOT NULL,
  avatar      text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS items (
  id           text PRIMARY KEY,
  title        text NOT NULL,
  category     text NOT NULL,
  category_name text NOT NULL,
  brand        text NOT NULL,
  price        integer NOT NULL,
  emoji        text NOT NULL,
  tags         jsonb NOT NULL DEFAULT '[]'::jsonb,
  color        text NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id          bigserial PRIMARY KEY,
  ts          timestamptz NOT NULL DEFAULT now(),
  user_id     text NOT NULL,
  item_id     text NOT NULL,
  type        text NOT NULL,
  source      text NOT NULL DEFAULT 'api',
  session_id  text,
  meta        jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS events_user_ts_idx ON events (user_id, ts DESC);
CREATE INDEX IF NOT EXISTS events_item_ts_idx ON events (item_id, ts DESC);
CREATE INDEX IF NOT EXISTS events_ts_idx ON events (ts DESC);

CREATE TABLE IF NOT EXISTS impressions (
  id          bigserial PRIMARY KEY,
  ts          timestamptz NOT NULL DEFAULT now(),
  user_id     text NOT NULL,
  item_id     text NOT NULL,
  source      text NOT NULL,
  score       real NOT NULL,
  features    jsonb NOT NULL,
  clicked     boolean NOT NULL DEFAULT false,
  clicked_at  timestamptz
);
CREATE INDEX IF NOT EXISTS impressions_user_item_idx
  ON impressions (user_id, item_id, ts DESC);

CREATE TABLE IF NOT EXISTS user_features (
  user_id     text PRIMARY KEY,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  events      bigint NOT NULL DEFAULT 0,
  payload     jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS item_stats (
  item_id     text PRIMARY KEY,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  views       bigint NOT NULL DEFAULT 0,
  clicks      bigint NOT NULL DEFAULT 0,
  carts       bigint NOT NULL DEFAULT 0,
  likes       bigint NOT NULL DEFAULT 0,
  ema_pop     real NOT NULL DEFAULT 0,
  ctr         real NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS model_state (
  key         text PRIMARY KEY,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  payload     jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS metrics_samples (
  id          bigserial PRIMARY KEY,
  ts          timestamptz NOT NULL DEFAULT now(),
  payload     jsonb NOT NULL
);
`;

let ready: Promise<void> | null = null;

export function initDb(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await pool.query(SCHEMA);
      console.log('[pg] схема готова');
    })();
  }
  return ready;
}

export async function closeDb(): Promise<void> {
  await pool.end();
}

export async function dbHealthy(): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
