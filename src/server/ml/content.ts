/** Контентная модель: соответствие категорий и тегов профилю пользователя. */
import type { CatalogItem } from '../../../shared/types.ts';

export function buildTagProfile(
  recentIds: string[],
  byId: Map<string, CatalogItem>,
): Map<string, number> {
  const profile = new Map<string, number>();
  recentIds.slice(0, 12).forEach((id, index) => {
    const item = byId.get(id);
    if (!item) return;
    const weight = 1 / (1 + index * 0.25);
    for (const tag of item.tags) {
      profile.set(tag, (profile.get(tag) ?? 0) + weight);
    }
  });
  return profile;
}

/** Оценка контентного соответствия в диапазоне [0, 1]. */
export function contentScore(
  cats: Record<string, number>,
  item: CatalogItem,
  tagProfile: Map<string, number>,
  maxCategoryWeight: number,
): number {
  const cat = maxCategoryWeight > 0 ? (cats[item.category] ?? 0) / maxCategoryWeight : 0;

  let tagHits = 0;
  for (const tag of item.tags) tagHits += tagProfile.get(tag) ?? 0;
  const tagScore = Math.min(1, tagHits / 3);

  return 0.72 * Math.min(1, cat) + 0.28 * tagScore;
}
