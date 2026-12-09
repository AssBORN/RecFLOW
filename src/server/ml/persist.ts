/** Сохранение и загрузка параметров моделей в PostgreSQL. */
import { one, query } from '../db.ts';
import { config } from '../config.ts';
import { BPRMF, type MFSnapshot } from './mf.ts';
import { combiner } from './combiner.ts';
import { currentModelVersion, mf, setMf, setModelVersion } from './runtime.ts';

export async function saveModels(): Promise<void> {
  await query(
    `INSERT INTO model_state (key, updated_at, payload) VALUES ('mf', now(), $1::jsonb)
     ON CONFLICT (key) DO UPDATE SET updated_at = now(), payload = EXCLUDED.payload`,
    [JSON.stringify(mf.serialize())],
  );
  await query(
    `INSERT INTO model_state (key, updated_at, payload) VALUES ('combiner', now(), $1::jsonb)
     ON CONFLICT (key) DO UPDATE SET updated_at = now(), payload = EXCLUDED.payload`,
    [JSON.stringify(combiner.serialize())],
  );
  await query(
    `INSERT INTO model_state (key, updated_at, payload) VALUES ('meta', now(), $1::jsonb)
     ON CONFLICT (key) DO UPDATE SET updated_at = now(), payload = EXCLUDED.payload`,
    [JSON.stringify({ version: currentModelVersion(), savedAt: new Date().toISOString() })],
  );
}

export async function loadModels(): Promise<boolean> {
  const rows = await query<{ key: string; payload: unknown }>(
    `SELECT key, payload FROM model_state WHERE key IN ('mf','combiner','meta')`,
  );
  const map = new Map(rows.rows.map((row) => [row.key, row.payload]));
  if (!map.has('mf')) return false;

  const mfSnapshot = map.get('mf') as MFSnapshot;
  if (mfSnapshot?.dim) {
    setMf(BPRMF.fromSnapshot(mfSnapshot, config.lr, config.reg));
  }
  const combinerSnapshot = map.get('combiner') as Parameters<typeof combiner.restore>[0] | undefined;
  if (combinerSnapshot) combiner.restore(combinerSnapshot);

  const meta = map.get('meta') as { version?: number } | undefined;
  if (meta?.version) setModelVersion(Number(meta.version));

  console.log(`[model] загружен снапшот: dim=${mf.dim}, updates=${mf.updates}`);
  return true;
}
