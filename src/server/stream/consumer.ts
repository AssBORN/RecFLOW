/**
 * Потоковый consumer (Redis Streams, consumer group).
 *
 * Читает события микробатчами через XREADGROUP, обновляет online-признаки,
 * дообучает BPR-MF и комбайнер, пишет сырой журнал и офлайн-агрегаты
 * в PostgreSQL.
 */
import { config } from '../config.ts';
import { redisStream } from '../redis.ts';
import { metrics } from '../metrics.ts';
import { query } from '../db.ts';
import { offlineWriter } from '../features/offlineStore.ts';
import { processEvent } from './processor.ts';
import { saveModels } from '../ml/persist.ts';
import type { EventType, StreamEvent } from '../../../shared/types.ts';

let running = false;
let loopPromise: Promise<void> | null = null;
let saveTimer: NodeJS.Timeout | null = null;

type EventRow = [number, string, string, string, string, string];

function fieldsToObject(fields: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i + 1 < fields.length; i += 2) out[fields[i]] = fields[i + 1];
  return out;
}

async function ensureGroup(): Promise<void> {
  try {
    await redisStream.xgroup('CREATE', config.streamKey, config.group, '$', 'MKSTREAM');
    console.log('[stream] consumer group создана');
  } catch (err) {
    const message = (err as Error).message ?? '';
    if (!message.includes('BUSYGROUP')) throw err;
  }
}

async function updateLag(): Promise<void> {
  try {
    const info = (await redisStream.xinfo('GROUPS', config.streamKey)) as unknown[];
    for (const group of info as unknown[][]) {
      const idx = (group as string[]).indexOf('lag');
      if (idx >= 0) {
        metrics.queueLag = Number((group as string[])[idx + 1] ?? 0);
        break;
      }
    }
  } catch {
    metrics.queueLag = 0;
  }
}

/** Журнал событий в PostgreSQL — источник для офлайн-обучения и аудита. */
async function persistEvents(rows: EventRow[]): Promise<void> {
  if (rows.length === 0) return;
  const values: string[] = [];
  const params: unknown[] = [];
  rows.forEach((row, i) => {
    const b = i * 6;
    values.push(`(to_timestamp($${b + 1} / 1000.0), $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6})`);
    params.push(row[0], row[1], row[2], row[3], row[4], row[5]);
  });
  await query(
    `INSERT INTO events (ts, user_id, item_id, type, source, session_id) VALUES ${values.join(',')}`,
    params,
  );
}

async function consumeBatch(): Promise<void> {
  const reply = (await redisStream.xreadgroup(
    'GROUP', config.group, config.consumer,
    'COUNT', String(config.batchSize),
    'BLOCK', String(config.blockMs),
    'STREAMS', config.streamKey, '>',
  )) as Array<[string, Array<[string, string[]]>]> | null;

  if (!reply || reply.length === 0) return;

  const started = performance.now();
  const ids: string[] = [];
  const rows: EventRow[] = [];

  for (const [, entries] of reply) {
    for (const [id, fields] of entries) {
      ids.push(id);
      const obj = fieldsToObject(fields);
      const event: StreamEvent = {
        ts: Number(obj.ts) || Date.now(),
        userId: obj.userId,
        itemId: obj.itemId,
        type: obj.type as EventType,
        source: obj.source ?? 'stream',
        sessionId: obj.sessionId || undefined,
      };

      rows.push([event.ts, event.userId, event.itemId, event.type, event.source, event.sessionId ?? '']);

      try {
        await processEvent(event);
      } catch (err) {
        metrics.recordError();
        console.error('[stream] ошибка обработки', id, (err as Error).message);
      }
    }
  }

  if (ids.length > 0) await redisStream.xack(config.streamKey, config.group, ...ids);
  await persistEvents(rows);

  metrics.recordBatch(performance.now() - started);
  await updateLag();
}

async function loop(): Promise<void> {
  while (running) {
    try {
      await consumeBatch();
      await offlineWriter.flush();
    } catch (err) {
      metrics.recordError();
      const message = (err as Error).message ?? '';
      if (message.includes('NOGROUP')) {
        // Поток пересоздан (например, после сброса) — восстанавливаем группу.
        await ensureGroup().catch(() => undefined);
        continue;
      }
      console.error('[stream] сбой цикла:', message);
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  }
}

export async function startConsumer(): Promise<void> {
  if (running) return;
  await ensureGroup();
  running = true;
  loopPromise = loop();
  saveTimer = setInterval(() => {
    void saveModels().catch((err) => console.error('[model] снапшот не сохранён:', err.message));
  }, 30_000);
  console.log('[stream] consumer запущен');
}

export async function stopConsumer(): Promise<void> {
  running = false;
  if (saveTimer) clearInterval(saveTimer);
  await loopPromise?.catch(() => undefined);
  await offlineWriter.flush(true);
  await saveModels().catch(() => undefined);
}
