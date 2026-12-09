/** Витрина: профиль пользователя, фильтры и каталог товаров. */
import type { CatalogItem, CategoryInfo, EventType, UserProfile } from '../../shared/types.ts';

const priceFormat = new Intl.NumberFormat('ru-RU');

function plural(n: number, one: string, few: string, many: string): string {
  const mod100 = n % 100;
  const mod10 = n % 10;
  if (mod100 >= 11 && mod100 <= 14) return many;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

export function ProfileStrip({
  profile,
  eventsPerSec,
}: {
  profile: UserProfile | null;
  eventsPerSec: number;
}) {
  if (!profile) return <div className="profile-strip skeleton" />;

  return (
    <div className="profile-strip">
      <div className="profile-main">
        <span className="avatar">{profile.avatar}</span>
        <div>
          <div className="profile-name">
            {profile.name}
            <span className="segment">{profile.segment}</span>
          </div>
          <div className="profile-sub">
            {profile.counters.views} {plural(profile.counters.views, 'просмотр', 'просмотра', 'просмотров')} ·{' '}
            {profile.counters.clicks} {plural(profile.counters.clicks, 'клик', 'клика', 'кликов')} ·{' '}
            {profile.counters.carts} в корзине
          </div>
        </div>
      </div>
      <div className="profile-cats">
        {profile.topCategories.slice(0, 4).map((cat) => (
          <div className="profile-cat" key={cat.category}>
            <span>{cat.name}</span>
            <b>{cat.weight}%</b>
            <i style={{ width: `${Math.min(100, cat.weight * 2.4)}%` }} />
          </div>
        ))}
      </div>
      <div className="profile-stream">
        <span className="profile-stream-value">{eventsPerSec.toFixed(1)}</span>
        <span className="profile-stream-label">соб./с в потоке</span>
      </div>
    </div>
  );
}

function ItemCard({
  item,
  recommended,
  onEvent,
}: {
  item: CatalogItem;
  recommended: boolean;
  onEvent: (item: CatalogItem, type: EventType) => void;
}) {
  return (
    <article
      className={`item-card ${recommended ? 'is-recommended' : ''}`}
      style={{ ['--accent' as string]: item.color }}
      onClick={() => onEvent(item, 'view')}
    >
      <div className="item-visual">
        <span className="item-emoji">{item.emoji}</span>
        <span className="item-cat">{item.categoryName}</span>
        {recommended && <span className="item-rec-flag">рекомендовано</span>}
      </div>
      <div className="item-body">
        <h3>{item.title}</h3>
        <div className="tags">
          {item.tags.slice(0, 2).map((tag) => (
            <span key={tag}>{tag}</span>
          ))}
        </div>
        <div className="item-foot">
          <span className="price">
            {priceFormat.format(item.price)} <small>₽</small>
          </span>
          <div className="item-actions">
            <button
              type="button"
              title="В избранное"
              onClick={(event) => {
                event.stopPropagation();
                onEvent(item, 'like');
              }}
            >
              ♥
            </button>
            <button
              type="button"
              title="В корзину"
              className="cart"
              onClick={(event) => {
                event.stopPropagation();
                onEvent(item, 'cart');
              }}
            >
              В корзину
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}

export function Catalog({
  items,
  categories,
  activeCategory,
  query,
  recommendedIds,
  onCategory,
  onQuery,
  onEvent,
}: {
  items: CatalogItem[];
  categories: CategoryInfo[];
  activeCategory: string;
  query: string;
  recommendedIds: Set<string>;
  onCategory: (id: string) => void;
  onQuery: (value: string) => void;
  onEvent: (item: CatalogItem, type: EventType) => void;
}) {
  return (
    <section className="catalog-section">
      <div className="filters">
        <div className="filter-pills">
          <button
            type="button"
            className={activeCategory === 'all' ? 'active' : ''}
            onClick={() => onCategory('all')}
          >
            Все
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              className={activeCategory === cat.id ? 'active' : ''}
              onClick={() => onCategory(cat.id)}
            >
              <span>{cat.emoji}</span> {cat.name}
            </button>
          ))}
        </div>
        <input
          type="search"
          placeholder="Поиск по каталогу…"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
        />
      </div>

      <div className="catalog-grid">
        {items.map((item) => (
          <ItemCard
            key={item.id}
            item={item}
            recommended={recommendedIds.has(item.id)}
            onEvent={onEvent}
          />
        ))}
        {items.length === 0 && <div className="empty">Ничего не найдено — измените фильтр.</div>}
      </div>
    </section>
  );
}
