/** Тесты генератора каталога: детерминированность и целостность. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCatalog, buildUsers, categories } from '../src/server/seedData.ts';

test('Каталог детерминирован и не содержит дублей', () => {
  const first = buildCatalog(20241128);
  const second = buildCatalog(20241128);
  assert.deepEqual(first.map((item) => item.id), second.map((item) => item.id));
  assert.equal(new Set(first.map((item) => item.id)).size, first.length);
  assert.ok(first.length > 150);
});

test('Цены положительны, категории известны', () => {
  const known = new Set(categories().map((cat) => cat.id));
  for (const product of buildCatalog(7)) {
    assert.ok(product.price > 0);
    assert.ok(known.has(product.category));
    assert.ok(product.tags.length >= 2);
  }
});

test('Пользователи получают уникальные id и сегменты', () => {
  const users = buildUsers(20241128);
  assert.equal(new Set(users.map((user) => user.id)).size, users.length);
  for (const user of users) {
    assert.ok(user.preferred.length >= 3);
    assert.ok(user.segment.length > 0);
  }
});
