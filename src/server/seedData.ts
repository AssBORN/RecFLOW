/**
 * Синтетический каталог и пользователи.
 * Данные детерминированы (seed), чтобы контрольный пример воспроизводился.
 */
import type { CatalogItem, CategoryInfo, UserInfo } from '../../shared/types.ts';
import { makeRng, pick } from './rng.ts';

export interface CategorySpec extends CategoryInfo {
  brands: string[];
  lines: string[];
  tags: string[];
  basePrice: number;
  priceSpread: number;
  count: number;
}

const CATEGORY_SPECS: CategorySpec[] = [
  {
    id: 'smartphones', name: 'Смартфоны', emoji: '📱', color: '#4f7cff',
    brands: ['Nova', 'Aster', 'Kite', 'Lumen'],
    lines: ['X', 'Pro', 'Air', 'Max', 'Neo'],
    tags: ['5G', 'AMOLED 120 Гц', 'IP68', 'NFC', 'камера 50 Мп', 'быстрая зарядка'],
    basePrice: 29_990, priceSpread: 90_000, count: 18,
  },
  {
    id: 'laptops', name: 'Ноутбуки', emoji: '💻', color: '#7c5cff',
    brands: ['Nova', 'Aster', 'Vertex', 'Orion'],
    lines: ['Book', 'Studio', 'Air', 'Force'],
    tags: ['16 ГБ RAM', 'SSD 1 ТБ', 'OLED', 'RTX', '14"', 'автономность 12 ч'],
    basePrice: 54_990, priceSpread: 150_000, count: 18,
  },
  {
    id: 'headphones', name: 'Наушники', emoji: '🎧', color: '#00c2a8',
    brands: ['Sonic', 'Aster', 'Kite', 'Lumen'],
    lines: ['Pods', 'Studio', 'Bass', 'Air'],
    tags: ['ANC', 'Bluetooth 5.3', 'LDAC', 'до 40 ч', 'вкладыши', 'накладные'],
    basePrice: 4_990, priceSpread: 32_000, count: 16,
  },
  {
    id: 'tablets', name: 'Планшеты', emoji: '📲', color: '#ff8a3d',
    brands: ['Nova', 'Aster', 'Kite'],
    lines: ['Pad', 'Tab', 'Note'],
    tags: ['11"', '120 Гц', 'стилус', 'LTE', '8 ГБ RAM'],
    basePrice: 24_990, priceSpread: 60_000, count: 14,
  },
  {
    id: 'smartwatch', name: 'Умные часы', emoji: '⌚', color: '#ff5c8a',
    brands: ['Pulse', 'Kite', 'Aster'],
    lines: ['Watch', 'Fit', 'Active'],
    tags: ['AMOLED', 'GPS', 'SpO2', '5 ATM', '7 дней'],
    basePrice: 9_990, priceSpread: 40_000, count: 14,
  },
  {
    id: 'cameras', name: 'Фото и видео', emoji: '📷', color: '#ffc93c',
    brands: ['Optika', 'Lumen', 'Vertex'],
    lines: ['Mirror', 'Action', 'Cinema'],
    tags: ['4K60', 'стабилизация', 'APS-C', 'объектив 24 мм', 'RAW'],
    basePrice: 34_990, priceSpread: 180_000, count: 14,
  },
  {
    id: 'consoles', name: 'Игровые приставки', emoji: '🎮', color: '#b45cff',
    brands: ['PlayCore', 'NexBox', 'Retro'],
    lines: ['Station', 'Box', 'Go'],
    tags: ['4K', '120 fps', 'SSD 1 ТБ', 'геймпад в комплекте', 'VR-ready'],
    basePrice: 39_990, priceSpread: 50_000, count: 10,
  },
  {
    id: 'monitors', name: 'Мониторы', emoji: '🖥️', color: '#3ddc97',
    brands: ['Vertex', 'Optika', 'Nova'],
    lines: ['View', 'Curve', 'Pro'],
    tags: ['27"', '144 Гц', 'IPS', '2K', 'HDR400', 'USB-C'],
    basePrice: 19_990, priceSpread: 80_000, count: 16,
  },
  {
    id: 'keyboards', name: 'Клавиатуры', emoji: '⌨️', color: '#5cc8ff',
    brands: ['KeyForge', 'Aster', 'Sonic'],
    lines: ['Mech', 'Air', 'Pro'],
    tags: ['hot-swap', 'RGB', 'wireless', '60%', 'тактильные свитчи'],
    basePrice: 3_990, priceSpread: 22_000, count: 14,
  },
  {
    id: 'mice', name: 'Мыши', emoji: '🖱️', color: '#ff6b6b',
    brands: ['KeyForge', 'Sonic', 'Vertex'],
    lines: ['Glide', 'Strike', 'Air'],
    tags: ['26 000 DPI', 'wireless', '58 г', 'PTFE', 'до 90 ч'],
    basePrice: 1_990, priceSpread: 14_000, count: 14,
  },
  {
    id: 'speakers', name: 'Колонки и аудио', emoji: '🔊', color: '#ffa94d',
    brands: ['Sonic', 'Lumen', 'Kite'],
    lines: ['Sound', 'Boom', 'Home'],
    tags: ['360°', 'Wi-Fi', 'AirPlay', '60 Вт', 'multiroom'],
    basePrice: 6_990, priceSpread: 40_000, count: 14,
  },
  {
    id: 'accessories', name: 'Аксессуары', emoji: '🔌', color: '#9aa7b8',
    brands: ['Volt', 'Kite', 'Aster'],
    lines: ['Hub', 'Charge', 'Cable'],
    tags: ['USB-C', '100 Вт', 'Power Delivery', 'MagSafe', '2 м'],
    basePrice: 990, priceSpread: 9_000, count: 16,
  },
];

const SEGMENTS: Array<{ name: string; preferred: string[] }> = [
  { name: 'Техноэнтузиаст', preferred: ['smartphones', 'laptops', 'smartwatch', 'headphones'] },
  { name: 'Геймер', preferred: ['consoles', 'monitors', 'keyboards', 'mice'] },
  { name: 'Студент', preferred: ['laptops', 'tablets', 'accessories', 'headphones'] },
  { name: 'Профи', preferred: ['cameras', 'monitors', 'laptops', 'accessories'] },
  { name: 'Семья', preferred: ['tablets', 'speakers', 'smartwatch', 'accessories'] },
];

const USER_NAMES = [
  'Алексей М.', 'Мария К.', 'Дмитрий С.', 'Анна П.', 'Иван Р.', 'Ольга В.',
  'Никита Т.', 'Софья Л.', 'Артём Н.', 'Елена Б.', 'Максим Ж.', 'Полина Ф.',
  'Сергей Г.', 'Ксения Д.', 'Роман Ш.', 'Вера А.', 'Павел Ю.', 'Дарья И.',
  'Егор О.', 'Алиса Ч.', 'Тимур Х.', 'Юлия З.', 'Лев Ц.', 'Марина Э.',
];

export interface SeedUser extends UserInfo {
  preferred: string[];
}

export function categories(): CategoryInfo[] {
  return CATEGORY_SPECS.map(({ id, name, emoji, color }) => ({ id, name, emoji, color }));
}

export function buildCatalog(seed: number): CatalogItem[] {
  const rng = makeRng(seed);
  const items: CatalogItem[] = [];

  for (const cat of CATEGORY_SPECS) {
    for (let n = 0; n < cat.count; n += 1) {
      const brand = pick(rng, cat.brands);
      const line = pick(rng, cat.lines);
      const model = 10 + Math.floor(rng() * 90);
      const price = Math.round((cat.basePrice + rng() * cat.priceSpread) / 10) * 10 - 10;

      const tagCount = 2 + Math.floor(rng() * 2);
      const tags: string[] = [];
      while (tags.length < tagCount) {
        const tag = pick(rng, cat.tags);
        if (!tags.includes(tag)) tags.push(tag);
      }

      items.push({
        id: `it_${cat.id}_${String(n + 1).padStart(2, '0')}`,
        title: `${brand} ${line} ${model}`,
        category: cat.id,
        categoryName: cat.name,
        brand,
        price,
        emoji: cat.emoji,
        tags,
        color: cat.color,
      });
    }
  }

  return items;
}

export function buildUsers(seed: number): SeedUser[] {
  const rng = makeRng(seed ^ 0x9e3779b9);
  return USER_NAMES.map((name, index) => {
    const segment = SEGMENTS[index % SEGMENTS.length];
    const initials = name
      .split(' ')
      .map((part) => part[0])
      .join('')
      .toUpperCase();

    return {
      id: `u_${String(index + 1).padStart(2, '0')}`,
      name,
      segment: segment.name,
      avatar: initials,
      preferred: segment.preferred,
    };
  });
}

export const SEGMENT_NAMES: string[] = SEGMENTS.map((segment) => segment.name);

export function categorySpec(id: string): CategorySpec | undefined {
  return CATEGORY_SPECS.find((cat) => cat.id === id);
}

export function categoryMap(): Map<string, CategoryInfo> {
  return new Map(categories().map((c) => [c.id, c]));
}

/** Вес события в модели: клик ценнее просмотра, покупка ценнее клика. */
export const EVENT_WEIGHTS: Record<string, number> = {
  view: 0.35,
  click: 1,
  cart: 2.2,
  like: 1.6,
};
