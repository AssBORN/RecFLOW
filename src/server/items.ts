/**
 * Добавление товаров из интерфейса/API.
 * Новинка сразу попадает в каталог, получает контентные признаки
 * и участвует в выдаче (сигнал новизны + холодный старт популярности).
 */
import type { CatalogItem } from '../../shared/types.ts';
import { query } from './db.ts';
import { getCatalog } from './catalog.ts';
import { categorySpec } from './seedData.ts';
import { mf } from './ml/runtime.ts';
import { InputError } from './users.ts';

export async function createItem(input: {
  title?: string;
  category?: string;
  price?: number | string;
  brand?: string;
  tags?: string[];
}): Promise<CatalogItem> {
  const title = (input.title ?? '').trim();
  if (title.length < 2 || title.length > 80) {
    throw new InputError('Название должно содержать от 2 до 80 символов');
  }

  const category = (input.category ?? '').trim();
  const spec = categorySpec(category);
  if (!spec) throw new InputError('Неизвестная категория');

  const price = Math.round(Number(input.price));
  if (!Number.isFinite(price) || price < 1 || price > 10_000_000) {
    throw new InputError('Цена должна быть числом от 1 до 10 000 000');
  }

  const tags = Array.isArray(input.tags)
    ? input.tags.map((tag) => String(tag).trim()).filter(Boolean).slice(0, 5)
    : [];
  for (const tag of tags) {
    if (tag.length > 32) throw new InputError('Тег длиннее 32 символов');
  }

  const catalog = getCatalog();
  const maxIndex = catalog.items.reduce((max, item) => {
    const match = /^it_custom_(\d+)$/.exec(item.id);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);

  const item: CatalogItem = {
    id: `it_custom_${String(maxIndex + 1).padStart(2, '0')}`,
    title,
    category,
    categoryName: spec.name,
    brand: (input.brand ?? 'Собственный').trim().slice(0, 40) || 'Собственный',
    price,
    emoji: spec.emoji,
    tags,
    color: spec.color,
  };

  await query(
    `INSERT INTO items (id, title, category, category_name, brand, price, emoji, tags, color)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)`,
    [item.id, item.title, item.category, item.categoryName, item.brand,
      item.price, item.emoji, JSON.stringify(item.tags), item.color],
  );

  catalog.items.unshift(item);
  catalog.byId.set(item.id, item);
  mf.setItems(catalog.items.map((entry) => entry.id));

  return item;
}
