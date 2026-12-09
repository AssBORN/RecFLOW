/**
 * Обработка одного события потока.
 * Одна и та же функция используется при живом потреблении и при «прогреве»
 * online-хранилища из истории.
 */
import type { EventType, StreamEvent } from '../../../shared/types.ts';
import { config } from '../config.ts';
import { one, query } from '../db.ts';
import { getCatalog } from '../catalog.ts';
import { onlineStore, type ItemFeatures, type UserFeatures } from '../features/onlineStore.ts';
import { offlineWriter } from '../features/offlineStore.ts';
import { bumpModelVersion, mf } from '../ml/runtime.ts';
import { combiner } from '../ml/combiner.ts';
import { metrics } from '../metrics.ts';
import { bus } from '../bus.ts';

const VALID_TYPES = new Set<EventType>(['view', 'click', 'cart', 'like']);

export function normalizeEvent(input: Partial<StreamEvent>): StreamEvent | null {
  if (!input.userId || !input.itemId || !input.type) return null;
  if (!VALID_TYPES.has(input.type as EventType)) return null;
  return {
    ts: Number(input.ts) || Date.now(),
    userId: String(input.userId),
    itemId: String(input.itemId),
    type: input.type as EventType,
    source: String(input.source ?? 'api'),
    sessionId: input.sessionId ? String(input.sessionId) : undefined,
  };
}

const FEEDBACK_TYPES = new Set<EventType>(['click', 'cart', 'like']);

/**
 * Обратная связь для комбайнера: клик по показу — положительный пример,
 * случайный непрокликанный показ того же пользователя — отрицательный.
 */
async function trainCombinerFromImpression(userId: string, itemId: string): Promise<void> {
  const positive = await one<{ features: number[] }>(
    `UPDATE impressions SET clicked = true, clicked_at = now()
     WHERE id = (
       SELECT id FROM impressions
       WHERE user_id = $1 AND item_id = $2 AND clicked = false
         AND ts > now() - ($3 || ' minutes')::interval
       ORDER BY ts DESC LIMIT 1
     )
     RETURNING features`,
    [userId, itemId, config.impressionWindowMin],
  );

  if (!positive) return;
  metrics.recordImpressionClick();

  const negative = await one<{ features: number[] }>(
    `SELECT features FROM impressions
     WHERE user_id = $1 AND clicked = false
       AND ts > now() - ($2 || ' minutes')::interval
     ORDER BY random() LIMIT 1`,
    [userId, config.impressionWindowMin],
  );

  if (negative && Array.isArray(positive.features)) {
    combiner.trainPair(positive.features, negative.features);
  }
}

export interface ProcessResult {
  user: UserFeatures;
  item: ItemFeatures;
}

export async function processEvent(event: StreamEvent, options: { train?: boolean } = {}): Promise<ProcessResult | null> {
  const catalog = getCatalog();
  const item = catalog.byId.get(event.itemId);
  const user = catalog.usersById.get(event.userId);
  if (!item || !user) return null;

  const updated = await onlineStore.applyEvent(
    event.userId,
    event.itemId,
    event.type,
    item.category,
    event.ts,
  );

  offlineWriter.recordUser(updated.user);
  offlineWriter.recordItem(updated.item);

  if (options.train !== false) {
    mf.train(event.userId, event.itemId, 2);
    if (mf.updates % 50 === 0) bumpModelVersion();
  }

  const isReplay = event.source === 'bootstrap';
  if (!isReplay) metrics.recordIngest(event.type, item.category);

  if (FEEDBACK_TYPES.has(event.type)) {
    await trainCombinerFromImpression(event.userId, event.itemId);
  }

  if (!isReplay) bus.emit('live:event', {
    ts: Date.now(),
    userId: event.userId,
    userName: user.name,
    itemId: event.itemId,
    itemTitle: item.title,
    type: event.type,
    category: item.category,
  });

  return updated;
}

/** Аккуратно помечает показы, которые пользователь увидел. */
export async function saveImpressions(
  rows: Array<{ userId: string; itemId: string; score: number; features: number[] }>,
): Promise<void> {
  if (rows.length === 0) return;
  const values: string[] = [];
  const params: unknown[] = [];
  rows.forEach((row, i) => {
    const b = i * 4;
    values.push(`($${b + 1}, $${b + 2}, 'panel', $${b + 3}, $${b + 4}::jsonb)`);
    params.push(row.userId, row.itemId, row.score, JSON.stringify(row.features));
  });
  await query(
    `INSERT INTO impressions (user_id, item_id, source, score, features)
     VALUES ${values.join(',')}`,
    params,
  );
  metrics.recordImpressions(rows.length);
}
