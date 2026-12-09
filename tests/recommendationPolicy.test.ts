import test from 'node:test';
import assert from 'node:assert/strict';
import { selectSlate } from '../src/server/ml/slate.ts';
import { chooseSimulationCategory, chooseRecommendedItem } from '../src/server/simulatorPolicy.ts';
import { makeRng } from '../src/server/rng.ts';

const ranked = [
  ...Array.from({ length: 20 }, (_, i) => ({ item: { id: `c${i}`, category: 'accessories' } })),
  ...['laptops', 'smartphones', 'headphones', 'monitors'].flatMap((category) =>
    Array.from({ length: 4 }, (_, i) => ({ item: { id: `${category}${i}`, category } })),
  ),
];

test('Популярные кабели не занимают все восемь мест, включая исследование', () => {
  for (let seed = 1; seed <= 100; seed += 1) {
    const result = selectSlate(ranked, 8, makeRng(seed), seed % 2);
    assert.equal(result.items.length, 8);
    assert.equal(new Set(result.items.map((entry) => entry.item.id)).size, 8);
    const counts = new Map<string, number>();
    for (const entry of result.items) {
      counts.set(entry.item.category, (counts.get(entry.item.category) ?? 0) + 1);
    }
    assert.ok(counts.size >= 4);
    assert.ok([...counts.values()].every((count) => count <= 2));
    assert.equal(result.exploration, seed % 2 === 1);
  }
  assert.deepEqual(selectSlate(ranked, 8, () => 1).items.slice(0, 2), ranked.slice(0, 2));
});

test('Маленький или узкий каталог возвращает все доступные места без дублей', () => {
  for (const candidates of [[], ranked.slice(0, 3), [...ranked.slice(0, 10), ranked[20]]]) {
    for (const k of [0, 1, 8, 50]) {
      const { items } = selectSlate(candidates, k, () => 0);
      assert.equal(items.length, Math.min(k, candidates.length));
      assert.equal(new Set(items.map((entry) => entry.item.id)).size, items.length);
    }
  }
});

test('Симулятор сохраняет независимые интересы даже при выдаче из одних кабелей', () => {
  const rng = makeRng(42);
  const available = ['accessories', 'laptops', 'smartphones', 'headphones', 'monitors'];
  const preferred = ['laptops', 'smartphones'];
  const cables = ranked.slice(0, 20).map((entry) => entry.item);
  const counts = new Map<string, number>();
  for (let i = 0; i < 10_000; i += 1) {
    const category = chooseSimulationCategory(preferred, available, rng)!;
    const recommendation = chooseRecommendedItem(cables, category, rng);
    assert.ok(!recommendation || recommendation.category === category);
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  assert.ok((counts.get('accessories') ?? 0) < 600, 'кабели остаются случайным интересом, а не захватывают поток');
  assert.ok((counts.get('laptops') ?? 0) > 4000);
  assert.ok((counts.get('smartphones') ?? 0) > 4000);
});

test('Симулятор учитывает доступный каталог и может выбрать рекомендацию ниже третьего места', () => {
  assert.equal(chooseSimulationCategory(['removed'], ['laptops'], () => 0), 'laptops');
  assert.equal(chooseSimulationCategory([], [], () => 0), null);
  const laptop = { id: 'laptop', category: 'laptops' };
  assert.equal(chooseRecommendedItem([...ranked.slice(0, 4).map((entry) => entry.item), laptop], 'laptops', () => 0), laptop);
});
