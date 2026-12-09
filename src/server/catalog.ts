/** Каталог и пользователи в памяти сервиса (read-only справочники). */
import type { CatalogItem, CategoryInfo, UserInfo } from '../../shared/types.ts';
import { many } from './db.ts';
import { categories } from './seedData.ts';

interface ItemRow {
  id: string;
  title: string;
  category: string;
  category_name: string;
  brand: string;
  price: number;
  emoji: string;
  tags: unknown;
  color: string;
}

interface UserRow {
  id: string;
  name: string;
  segment: string;
  avatar: string;
}

export interface Catalog {
  items: CatalogItem[];
  byId: Map<string, CatalogItem>;
  users: UserInfo[];
  usersById: Map<string, UserInfo>;
  categories: CategoryInfo[];
  categoryNames: Map<string, string>;
}

let catalog: Catalog | null = null;

export async function loadCatalog(): Promise<Catalog> {
  const itemRows = await many<ItemRow>(
    'SELECT id, title, category, category_name, brand, price, emoji, tags, color FROM items ORDER BY price DESC',
  );
  const userRows = await many<UserRow>('SELECT id, name, segment, avatar FROM users ORDER BY id');

  const items: CatalogItem[] = itemRows.map((row) => ({
    id: row.id,
    title: row.title,
    category: row.category,
    categoryName: row.category_name,
    brand: row.brand,
    price: Number(row.price),
    emoji: row.emoji,
    tags: Array.isArray(row.tags) ? (row.tags as string[]) : [],
    color: row.color,
  }));

  const cats = categories();

  catalog = {
    items,
    byId: new Map(items.map((item) => [item.id, item])),
    users: userRows,
    usersById: new Map(userRows.map((user) => [user.id, user])),
    categories: cats,
    categoryNames: new Map(cats.map((c) => [c.id, c.name])),
  };

  return catalog;
}

export function getCatalog(): Catalog {
  if (!catalog) throw new Error('Каталог ещё не загружен');
  return catalog;
}

export function categoryName(id: string): string {
  return catalog?.categoryNames.get(id) ?? id;
}
