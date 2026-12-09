/** Корневой компонент: витрина, аналитика и SSE-подписка. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BootstrapResponse,
  CatalogItem,
  EventType,
  LiveEvent,
  Metrics,
  RecommendationResponse,
  UserProfile,
} from '../shared/types.ts';
import { api } from './api.ts';
import { Catalog, ProfileStrip } from './components/Catalog.tsx';
import { RecPanel } from './components/RecPanel.tsx';
import { Analytics } from './components/Analytics.tsx';
import { LiveDot } from './components/ui.tsx';

type Tab = 'catalog' | 'analytics';

const EVENT_TOAST: Record<EventType, string> = {
  view: 'просмотр отправлен в поток',
  click: 'клик отправлен в поток',
  cart: 'товар добавлен в корзину',
  like: 'добавлено в избранное',
};

export default function App() {
  const [boot, setBoot] = useState<BootstrapResponse | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(() =>
    new URLSearchParams(window.location.search).get('tab') === 'analytics' ? 'analytics' : 'catalog',
  );
  const [userId, setUserId] = useState('u_01');
  const requestedUser = typeof window !== 'undefined'
    ? new URLSearchParams(window.location.search).get('user')
    : null;
  const [recs, setRecs] = useState<RecommendationResponse | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [feed, setFeed] = useState<LiveEvent[]>([]);
  const [connected, setConnected] = useState(false);
  const [simulator, setSimulator] = useState({ enabled: false, rate: 8 });
  const [usage, setUsage] = useState<{ events: number; impressions: number } | null>(null);
  const [category, setCategory] = useState('all');
  const [query, setQuery] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2200);
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [bootstrap, initialMetrics] = await Promise.all([api.bootstrap(), api.metrics()]);
        if (!alive) return;
        setBoot(bootstrap);
        setSimulator(bootstrap.simulator);
        setMetrics(initialMetrics);
        if (bootstrap.users.length > 0) {
          const preferred = requestedUser
            ? bootstrap.users.find((user) => user.id === requestedUser)
            : undefined;
          setUserId(preferred?.id ?? bootstrap.users[0].id);
        }
      } catch (err) {
        if (alive) setBootError((err as Error).message);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Состояние симулятора приходит и в метриках — держим UI синхронным.
  useEffect(() => {
    if (!metrics) return;
    setSimulator((prev) =>
      prev.enabled === metrics.simulator.enabled && prev.rate === metrics.simulator.rate
        ? prev
        : metrics.simulator,
    );
  }, [metrics]);

  // Смена пользователя: профиль и стартовые рекомендации.
  useEffect(() => {
    let alive = true;
    setRecs(null);
    void api
      .profile(userId)
      .then((data) => alive && setProfile(data))
      .catch(() => undefined);
    void api
      .recommendations(userId, 8)
      .then((data) => alive && setRecs(data))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [userId]);

  // SSE-подписка. Пересоздаётся при смене пользователя.
  useEffect(() => {
    const source = new EventSource(`/api/stream?userId=${encodeURIComponent(userId)}`);

    const onOpen = () => setConnected(true);
    const onError = () => setConnected(false);
    const onMetrics = (event: MessageEvent) => {
      try {
        setMetrics(JSON.parse(event.data) as Metrics);
      } catch {
        /* игнорируем битый кадр */
      }
    };
    const onRecommendations = (event: MessageEvent) => {
      try {
        setRecs(JSON.parse(event.data) as RecommendationResponse);
      } catch {
        /* игнорируем битый кадр */
      }
    };
    const onEvent = (event: MessageEvent) => {
      try {
        const live = JSON.parse(event.data) as LiveEvent;
        setFeed((prev) => {
          const next = prev[0]?.ts === live.ts && prev[0]?.itemId === live.itemId ? prev : [live, ...prev];
          return next.slice(0, 40);
        });
      } catch {
        /* игнорируем битый кадр */
      }
    };

    source.addEventListener('open', onOpen);
    source.addEventListener('error', onError);
    source.addEventListener('metrics', onMetrics as EventListener);
    source.addEventListener('recommendations', onRecommendations as EventListener);
    source.addEventListener('event', onEvent as EventListener);

    return () => {
      source.removeEventListener('open', onOpen);
      source.removeEventListener('error', onError);
      source.removeEventListener('metrics', onMetrics as EventListener);
      source.removeEventListener('recommendations', onRecommendations as EventListener);
      source.removeEventListener('event', onEvent as EventListener);
      source.close();
      setConnected(false);
    };
  }, [userId]);

  // Счётчики Postgres нужны только на вкладке аналитики.
  useEffect(() => {
    if (tab !== 'analytics') return;
    let alive = true;
    const load = () => {
      void api
        .usage()
        .then((data) => alive && setUsage(data))
        .catch(() => undefined);
    };
    load();
    const timer = window.setInterval(load, 8000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [tab]);

  const sendEvent = useCallback(
    async (item: CatalogItem, type: EventType) => {
      try {
        await api.sendEvent(userId, item.id, type);
        showToast(`${item.title} — ${EVENT_TOAST[type]}`);
        window.setTimeout(() => {
          void api.profile(userId).then(setProfile).catch(() => undefined);
        }, 700);
      } catch (err) {
        showToast(`Не удалось отправить событие: ${(err as Error).message}`);
      }
    },
    [userId, showToast],
  );

  const handleSimulator = useCallback(
    (enabled: boolean, rate: number) => {
      setSimulator({ enabled, rate });
      void api
        .simulator(enabled, rate)
        .then((state) => setSimulator(state))
        .catch((err) => showToast(`Симулятор: ${(err as Error).message}`));
    },
    [showToast],
  );

  const handleCreateUser = useCallback(
    async (name: string, segment: string) => {
      const { user } = await api.createUser(name, segment);
      const fresh = await api.bootstrap();
      setBoot(fresh);
      setUserId(user.id);
      setTab('catalog');
      showToast(`Профиль «${user.name}» создан, рекомендации — с холодного старта`);
    },
    [showToast],
  );

  const handleCreateItem = useCallback(
    async (data: { title: string; category: string; price: number; tags: string[] }) => {
      const { item } = await api.createItem(data);
      const fresh = await api.bootstrap();
      setBoot(fresh);
      showToast(`Товар «${item.title}» добавлен в каталог`);
    },
    [showToast],
  );

  const handleReset = useCallback(async () => {
    await api.reset();
    setRecs(null);
    setFeed([]);
    setProfile(null);
    void api.profile(userId).then(setProfile).catch(() => undefined);
    void api.recommendations(userId, 8).then(setRecs).catch(() => undefined);
    showToast('База пересоздана, модели обучены на истории');
  }, [userId, showToast]);

  if (bootError) {
    return (
      <div className="fatal">
        <h1>RecFlow</h1>
        <p>Не удалось загрузить приложение: {bootError}</p>
        <p>Проверьте, что API запущен: <code>npm start</code></p>
      </div>
    );
  }

  if (!boot) {
    return (
      <div className="splash">
        <div className="splash-mark">RF</div>
        <p>Поднимаем поток рекомендаций…</p>
      </div>
    );
  }

  const filteredItems = boot.catalog.filter((item) => {
    if (category !== 'all' && item.category !== category) return false;
    if (query && !`${item.title} ${item.brand} ${item.tags.join(' ')}`.toLowerCase().includes(query.toLowerCase())) return false;
    return true;
  });

  const recommendedIds = new Set(recs?.items.map((entry) => entry.item.id) ?? []);
  const currentUser = boot.users.find((user) => user.id === userId);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true">
              <path
                d="M9 23V9h7a5 5 0 0 1 0 10h-4l6 4"
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <div>
            <h1>RecFlow</h1>
            <p>real-time recsys · streaming ML · feature store</p>
          </div>
        </div>

        <nav className="tabs">
          <button
            type="button"
            className={tab === 'catalog' ? 'active' : ''}
            onClick={() => setTab('catalog')}
          >
            Витрина
          </button>
          <button
            type="button"
            className={tab === 'analytics' ? 'active' : ''}
            onClick={() => setTab('analytics')}
          >
            Аналитика
          </button>
        </nav>

        <div className="topbar-right">
          <LiveDot active={connected} label={connected ? 'поток онлайн' : 'нет связи'} />
          <label className="user-select">
            <span>Профиль</span>
            <select value={userId} onChange={(event) => setUserId(event.target.value)}>
              {boot.users.map((user) => (
                <option value={user.id} key={user.id}>
                  {user.name} · {user.segment}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={`sim-toggle ${simulator.enabled ? 'on' : ''}`}
            onClick={() => handleSimulator(!simulator.enabled, simulator.rate || 8)}
            title="Синтетический трафик"
          >
            <i />
            {simulator.enabled ? `поток ${simulator.rate}/с` : 'симулятор'}
          </button>
        </div>
      </header>

      <main className="main">
        {tab === 'catalog' ? (
          <div className="shop-layout">
            <div className="shop-main">
              <ProfileStrip profile={profile} eventsPerSec={metrics?.eventsPerSec ?? 0} />
              <Catalog
                items={filteredItems}
                categories={boot.categories}
                activeCategory={category}
                query={query}
                recommendedIds={recommendedIds}
                onCategory={setCategory}
                onQuery={setQuery}
                onEvent={(item, type) => void sendEvent(item, type)}
              />
            </div>
            <RecPanel
              recs={recs}
              onSelect={(item) => void sendEvent(item, 'click')}
            />
          </div>
        ) : (
          <Analytics
            metrics={metrics}
            feed={feed}
            usage={usage}
            simulator={simulator}
            segments={boot.segments}
            categories={boot.categories}
            onSimulator={handleSimulator}
            onReset={handleReset}
            onSnapshot={async () => {
              await api.snapshot();
            }}
            onCreateUser={handleCreateUser}
            onCreateItem={handleCreateItem}
          />
        )}
      </main>

      <footer className="footer">
        <span>
          {currentUser ? `${currentUser.name} · ${currentUser.segment}` : ''}
        </span>
        <span>
          BPR-MF {boot.model.dim}D · модель v{boot.model.version} · {boot.catalog.length} товаров
        </span>
      </footer>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
