/**
 * Рекомендательный сервис.
 *
 * Горячий путь: online features из Redis → четыре сигнала → обучаемый
 * комбайнер → top-K. Показы пишутся в лог для CTR и обратной связи.
 */
import type { CatalogItem, RecItem, RecommendationResponse, ScoreBreakdown } from '../../../shared/types.ts';
import { config } from '../config.ts';
import { getCatalog } from '../catalog.ts';
import { onlineStore, decay } from '../features/onlineStore.ts';
import { buildTagProfile, contentScore } from '../ml/content.ts';
import { combiner } from '../ml/combiner.ts';
import { mf, currentModelVersion } from '../ml/runtime.ts';
import { metrics } from '../metrics.ts';
import { saveImpressions } from '../stream/processor.ts';
import { selectSlate } from './slate.ts';

const EXPLORATION_RATE = 0.08;

function minMax(value: number, min: number, max: number): number {
  if (!Number.isFinite(value) || max <= min) return 0.5;
  return Math.max(0, Math.min(1, (value - min) / (max - min)));
}

interface Scored {
  item: CatalogItem;
  score: number;
  breakdown: ScoreBreakdown;
  features: number[];
  reason: string;
}

function reasonFor(breakdown: ScoreBreakdown, weights: number[], item: CatalogItem): string {
  const contributions: Array<[string, number]> = [
    ['mf', weights[0] * breakdown.mf],
    ['content', weights[1] * breakdown.content],
    ['popularity', weights[2] * breakdown.popularity],
    ['novelty', weights[3] * breakdown.novelty],
  ];
  contributions.sort((a, b) => b[1] - a[1]);
  switch (contributions[0][0]) {
    case 'mf':
      return 'похоже на вашу историю';
    case 'content':
      return `ваш интерес: ${item.categoryName.toLowerCase()}`;
    case 'popularity':
      return 'популярно прямо сейчас';
    default:
      return 'новинка в каталоге';
  }
}

export async function recommend(userId: string, k = 8): Promise<RecommendationResponse> {
  const started = performance.now();
  const catalog = getCatalog();
  const user = catalog.usersById.get(userId);
  if (!user) throw new Error('Пользователь не найден');

  const featuresUser = await onlineStore.getUser(userId);
  const allItems = catalog.items;
  const itemFeatures = await onlineStore.getItems(allItems.map((item) => item.id));

  const now = Date.now();
  const halfLifeMs = config.popHalfLifeH * 60 * 60 * 1000;
  const seen = new Set(featuresUser.recent);

  let candidates = allItems.filter((item) => !seen.has(item.id));
  if (candidates.length < k * 2) candidates = [...allItems];

  const catValues = Object.values(featuresUser.cats);
  const maxCat = catValues.length > 0 ? Math.max(...catValues) : 0;
  const tagProfile = buildTagProfile(featuresUser.recent, catalog.byId);

  // Сырые MF-оценки нормируются по текущему набору кандидатов.
  const mfRaw = new Map<string, number>();
  let mfMin = Number.POSITIVE_INFINITY;
  let mfMax = Number.NEGATIVE_INFINITY;
  for (const item of candidates) {
    const s = mf.score(userId, item.id);
    mfRaw.set(item.id, s);
    if (s < mfMin) mfMin = s;
    if (s > mfMax) mfMax = s;
  }

  let maxPop = 0;
  const popEff = new Map<string, number>();
  for (const item of candidates) {
    const f = itemFeatures.get(item.id);
    const value = f ? decay(f.pop, now - f.popAt, halfLifeMs) : 0;
    popEff.set(item.id, value);
    if (value > maxPop) maxPop = value;
  }

  // Холодный старт: без истории MF-фактор пользователя случаен, поэтому
  // опираемся на популярность и контент, а не на «похоже на историю».
  const hasHistory = featuresUser.recent.length > 0;
  const weights = combiner.weights;
  const scored: Scored[] = candidates.map((item) => {
    const f = itemFeatures.get(item.id);
    const mfScore = hasHistory ? minMax(mfRaw.get(item.id) ?? 0, mfMin, mfMax) : 0;
    const content = contentScore(featuresUser.cats, item, tagProfile, maxCat);
    const popularity = maxPop > 0 ? (popEff.get(item.id) ?? 0) / maxPop : 0;
    const novelty = 1 - Math.min(1, (f?.views ?? 0) / 80);

    const breakdown: ScoreBreakdown = {
      mf: Number(mfScore.toFixed(3)),
      content: Number(content.toFixed(3)),
      popularity: Number(popularity.toFixed(3)),
      novelty: Number(novelty.toFixed(3)),
    };
    const x = [mfScore, content, popularity, novelty];
    const p = combiner.predict(x);

    return {
      item,
      score: p,
      breakdown,
      features: x,
      reason: reasonFor(breakdown, weights, item),
    };
  });

  scored.sort((a, b) => b.score - a.score);
  const slate = selectSlate(scored, k, Math.random, EXPLORATION_RATE);
  const exploration = slate.exploration;
  const top = slate.items.map((entry, index) =>
    exploration && index === slate.items.length - 1
      ? { ...entry, reason: 'исследуем ваш вкус' }
      : entry,
  );

  const latencyMs = performance.now() - started;
  metrics.recordRecommend(latencyMs);

  const items: RecItem[] = top.map((entry) => ({
    item: entry.item,
    score: Number((entry.score * 100).toFixed(1)),
    reason: entry.reason,
    breakdown: entry.breakdown,
  }));

  // Лог показов пишется асинхронно и не влияет на latency ответа.
  void saveImpressions(
    top.map((entry) => ({
      userId,
      itemId: entry.item.id,
      score: Number(entry.score.toFixed(4)),
      features: entry.features,
    })),
  ).catch((err) => console.error('[impressions] не сохранены:', (err as Error).message));

  return {
    userId,
    items,
    generatedAt: new Date().toISOString(),
    latencyMs: Number(latencyMs.toFixed(2)),
    modelVersion: currentModelVersion(),
    exploration,
  };
}

/** Профиль пользователя из online feature store (для панели «Профиль»). */
export async function getUserProfile(userId: string) {
  const catalog = getCatalog();
  const user = catalog.usersById.get(userId);
  if (!user) throw new Error('Пользователь не найден');

  const features = await onlineStore.getUser(userId);
  const topCategories = Object.entries(features.cats)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([category, weight]) => ({
      category,
      name: catalog.categoryNames.get(category) ?? category,
      weight: Number(weight.toFixed(2)),
    }));

  const recent = features.recent
    .slice(0, 6)
    .map((id) => catalog.byId.get(id))
    .filter((item): item is CatalogItem => Boolean(item));

  const total = Math.max(1, Math.max(...Object.values(features.cats), 1));
  return {
    userId,
    name: user.name,
    segment: user.segment,
    avatar: user.avatar,
    topCategories: topCategories.map((c) => ({
      ...c,
      weight: Number(((c.weight / total) * 100).toFixed(1)),
    })),
    recent,
    counters: {
      views: features.views,
      clicks: features.clicks,
      carts: features.carts,
      likes: features.likes,
    },
    mfNorm: Number(mf.norm(userId).toFixed(3)),
    updatedAt: new Date(features.lastSeenMs || Date.now()).toISOString(),
    source: 'online' as const,
  };
}
