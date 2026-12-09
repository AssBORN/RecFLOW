/**
 * Старт приложения: схема, тестовые данные, загрузка моделей и прогрев
 * online feature store из истории (если Redis пуст).
 */
import { initDb, many, one } from './db.ts';
import { redis } from './redis.ts';
import { ensureSeed } from './seed.ts';
import { loadCatalog } from './catalog.ts';
import { onlineStore } from './features/onlineStore.ts';
import { loadModels, saveModels } from './ml/persist.ts';
import { mf } from './ml/runtime.ts';
import { processEvent } from './stream/processor.ts';
import { metrics } from './metrics.ts';
import type { EventType } from '../../shared/types.ts';

interface EventRow {
  user_id: string;
  item_id: string;
  type: string;
  ts: Date;
}

/** Прогон истории через тот же обработчик, что и живой поток. */
export async function replayHistory(limit = 4_000, train = true): Promise<number> {
  const rows = await many<EventRow>(
    `SELECT user_id, item_id, type, ts FROM (
       SELECT user_id, item_id, type, ts FROM events ORDER BY ts DESC LIMIT $1
     ) AS recent ORDER BY ts ASC`,
    [limit],
  );

  for (const row of rows) {
    await processEvent(
      {
        userId: row.user_id,
        itemId: row.item_id,
        type: row.type as EventType,
        source: 'bootstrap',
        ts: new Date(row.ts).getTime(),
      },
      { train },
    );
  }
  return rows.length;
}

/** Распределение событий по категориям за всё время — для графиков. */
async function loadCategoryTotals(): Promise<void> {
  const rows = await many<{ category: string; count: string }>(
    `SELECT i.category, count(*)::text AS count
     FROM events e JOIN items i ON i.id = e.item_id
     GROUP BY i.category`,
  );
  for (const row of rows) {
    metrics.byCategory.set(row.category, Number(row.count));
  }
}

export async function bootstrap(): Promise<void> {
  await initDb();
  await ensureSeed();

  const catalog = await loadCatalog();
  const hasModel = await loadModels();
  // loadModels заменяет экземпляр MF. Пул отрицательных примеров нужен
  // именно восстановленной модели, иначе train увеличивает счетчик без обучения.
  mf.setItems(catalog.items.map((item) => item.id));
  const { users } = await onlineStore.size();

  if (users === 0) {
    const replayed = await replayHistory(4_000, !hasModel);
    console.log(`[bootstrap] online store прогрет: ${replayed} событий`);
    if (!hasModel) {
      await saveModels();
      console.log('[bootstrap] модель обучена на истории');
    }
  }

  // Итоги по категориям считаем после прогрева, чтобы не задвоить историю.
  await loadCategoryTotals();
  const impressions = await one<{ total: string; clicked: string }>(
    'SELECT count(*)::text AS total, count(*) FILTER (WHERE clicked)::text AS clicked FROM impressions',
  );
  if (impressions) {
    metrics.impressions = Number(impressions.total);
    metrics.clicks = Number(impressions.clicked);
  }

  await redis.ping();
}
