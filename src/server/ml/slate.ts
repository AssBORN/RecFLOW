/** Сохраняет релевантность, ограничивая повторения одной категории в выдаче. */
interface Candidate {
  item: { id: string; category: string };
}

export function selectSlate<T extends Candidate>(
  ranked: T[],
  k: number,
  rng: () => number = Math.random,
  explorationRate = 0.08,
): { items: T[]; exploration: boolean } {
  const size = Math.min(Math.max(0, Math.floor(k)), ranked.length);
  if (size === 0) return { items: [], exploration: false };
  const categories = new Set(ranked.map((entry) => entry.item.category));
  const cap = Math.ceil(size / Math.min(4, categories.size));
  const counts = new Map<string, number>();
  const selected = new Set<string>();
  const items: T[] = [];

  for (const entry of ranked) {
    const category = entry.item.category;
    if ((counts.get(category) ?? 0) >= cap) continue;
    items.push(entry);
    selected.add(entry.item.id);
    counts.set(category, (counts.get(category) ?? 0) + 1);
    if (items.length === size) break;
  }

  // Для узкого каталога полнота выдачи важнее строгого лимита категории.
  for (const entry of ranked) {
    if (items.length === size) break;
    if (selected.has(entry.item.id)) continue;
    items.push(entry);
    selected.add(entry.item.id);
    const category = entry.item.category;
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }

  if (rng() >= explorationRate) return { items, exploration: false };
  const last = items[items.length - 1];
  const alternatives = ranked.filter((entry) => {
    if (selected.has(entry.item.id)) return false;
    const category = entry.item.category;
    const remaining = (counts.get(category) ?? 0) - (category === last.item.category ? 1 : 0);
    return remaining < cap;
  });
  if (alternatives.length === 0) return { items, exploration: false };
  items[items.length - 1] = alternatives[Math.floor(rng() * alternatives.length)];
  return { items, exploration: true };
}
