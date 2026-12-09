/**
 * Генератор тестового трафика.
 * Имитирует поведение пользователей, чтобы поток и метрики были «живыми»
 * без ручных действий в интерфейсе. Часть кликов совершается по реальным
 * рекомендациям — так появляются показы и честный CTR.
 */
import { getCatalog } from './catalog.ts';
import { buildUsers } from './seedData.ts';
import { PROTECTED_SEED } from './config.ts';
import { ingestEvent } from './stream/ingest.ts';
import { recommend } from './ml/recommender.ts';
import { metrics } from './metrics.ts';
import { makeRng, pick } from './rng.ts';
import { chooseSimulationCategory, chooseRecommendedItem } from './simulatorPolicy.ts';
import type { CatalogItem, EventType } from '../../shared/types.ts';

const rng = makeRng(PROTECTED_SEED ^ 0x1234);
const segmentPreferences = new Map(
  buildUsers(PROTECTED_SEED).map((user) => [user.id, user.preferred]),
);

let enabled = false;
let rate = 6;
let timer: NodeJS.Timeout | null = null;
let tokens = 0;

function randomType(): EventType {
  const r = rng();
  if (r < 0.72) return 'view';
  if (r < 0.9) return 'click';
  if (r < 0.97) return 'cart';
  return 'like';
}

async function pickItemFromRecommendations(userId: string, category: string): Promise<CatalogItem | null> {
  try {
    const recs = await recommend(userId, 8);
    if (recs.items.length === 0) return null;
    return chooseRecommendedItem(recs.items.map((entry) => entry.item), category, rng);
  } catch {
    return null;
  }
}

async function tick(): Promise<void> {
  if (!enabled) return;
  tokens = Math.min(tokens + rate / 5, 40);

  while (tokens >= 1) {
    tokens -= 1;
    const catalog = getCatalog();
    const user = pick(rng, catalog.users);

    // Сначала независимое намерение пользователя, затем выбор товара.
    // Иначе симулятор начинает подтверждать любую ошибку рекомендателя.
    const seedUser = catalog.users.find((entry) =>
      entry.segment === user.segment && segmentPreferences.has(entry.id),
    );
    const preferred = segmentPreferences.get(user.id)
      ?? (seedUser ? segmentPreferences.get(seedUser.id) : undefined)
      ?? [];
    const category = chooseSimulationCategory(preferred, catalog.categories.map((c) => c.id), rng);
    if (!category) continue;

    const pool = catalog.items.filter((item) => item.category === category);
    if (pool.length === 0) continue;
    let item = pick(rng, pool);

    const type = randomType();
    if (type !== 'view' && rng() < 0.7) {
      const recommended = await pickItemFromRecommendations(user.id, category);
      if (recommended) item = recommended;
    }

    try {
      await ingestEvent({
        userId: user.id,
        itemId: item.id,
        type,
        source: 'simulator',
      });
    } catch {
      // Redis может быть недоступен — просто пропускаем тик.
    }
  }
}

export function startSimulator(ratePerSec = rate): void {
  rate = Math.max(1, Math.min(40, ratePerSec));
  enabled = true;
  metrics.simulatorEnabled = true;
  metrics.simulatorRate = rate;
  if (!timer) {
    timer = setInterval(() => {
      void tick();
    }, 200);
  }
}

export function stopSimulator(): void {
  enabled = false;
  metrics.simulatorEnabled = false;
  tokens = 0;
}

export function simulatorState(): { enabled: boolean; rate: number } {
  return { enabled, rate };
}
