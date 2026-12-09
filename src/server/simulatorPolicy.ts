/** Предпочтения симулятора независимы от результатов обучения рекомендателя. */
export function chooseSimulationCategory(
  preferred: string[],
  available: string[],
  rng: () => number,
): string | null {
  if (available.length === 0) return null;
  const valid = preferred.filter((category) => available.includes(category));
  const pool = valid.length > 0 && rng() < 0.8 ? valid : available;
  return pool[Math.floor(rng() * pool.length)];
}

export function chooseRecommendedItem<T extends { category: string }>(
  items: T[],
  desiredCategory: string,
  rng: () => number,
): T | null {
  const matching = items.filter((item) => item.category === desiredCategory);
  return matching.length > 0 ? matching[Math.floor(rng() * matching.length)] : null;
}
