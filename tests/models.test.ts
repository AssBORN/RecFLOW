/** Тесты обучаемого комбайнера и контентной модели. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Combiner } from '../src/server/ml/combiner.ts';
import { buildTagProfile, contentScore } from '../src/server/ml/content.ts';
import type { CatalogItem } from '../shared/types.ts';

function item(partial: Partial<CatalogItem> & { id: string }): CatalogItem {
  return {
    title: 'Test',
    category: 'laptops',
    categoryName: 'Ноутбуки',
    brand: 'T',
    price: 1000,
    emoji: '💻',
    tags: [],
    color: '#fff',
    ...partial,
  };
}

test('Комбайнер возвращает вероятность в диапазоне (0, 1)', () => {
  const combiner = new Combiner();
  assert.ok(combiner.predict([0, 0, 0, 0]) > 0);
  assert.ok(combiner.predict([1, 1, 1, 1]) < 1);
});

test('Парное обучение сдвигает веса к признакам позитивного примера', () => {
  const combiner = new Combiner();
  const before = [...combiner.weights];
  for (let i = 0; i < 200; i += 1) {
    combiner.trainPair([1, 0, 0, 0], [0, 1, 0, 0]);
  }
  assert.ok(combiner.weights[0] > before[0], 'вес MF должен вырасти');
  assert.ok(combiner.weights[0] <= 1.4, 'вес ограничен сверху');
  assert.equal(combiner.updates, 200);
});

test('Контентная модель выше оценивает любимую категорию', () => {
  const laptop = item({ id: 'l1', tags: ['SSD'] });
  const phone = item({ id: 'p1', category: 'smartphones', categoryName: 'Смартфоны', tags: [] });
  const profile = buildTagProfile(['l1'], new Map([['l1', laptop]]));
  const laptopScore = contentScore({ laptops: 5, smartphones: 0.2 }, laptop, profile, 5);
  const phoneScore = contentScore({ laptops: 5, smartphones: 0.2 }, phone, profile, 5);
  assert.ok(laptopScore > phoneScore);
  assert.ok(laptopScore <= 1 && phoneScore >= 0);
});
