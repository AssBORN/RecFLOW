/** Аналитика реального времени: метрики потока, модели и feature store. */
import { useState } from 'react';
import type { CategoryInfo, LiveEvent, Metrics } from '../../shared/types.ts';
import { Panel, Sparkline, StatCard, WeightBar } from './ui.tsx';
import { DataForms } from './DataForms.tsx';

const EVENT_COLORS: Record<string, string> = {
  view: '#4dd6ff',
  click: '#a8ff4d',
  cart: '#ffc94d',
  like: '#ff7aa2',
};

const EVENT_LABELS: Record<string, string> = {
  view: 'просмотр',
  click: 'клик',
  cart: 'корзина',
  like: 'лайк',
};

export function Analytics({
  metrics,
  feed,
  usage,
  simulator,
  segments,
  categories,
  onSimulator,
  onReset,
  onSnapshot,
  onCreateUser,
  onCreateItem,
}: {
  metrics: Metrics | null;
  feed: LiveEvent[];
  usage: { events: number; impressions: number } | null;
  simulator: { enabled: boolean; rate: number };
  segments: string[];
  categories: CategoryInfo[];
  onSimulator: (enabled: boolean, rate: number) => void;
  onReset: () => Promise<void>;
  onSnapshot: () => Promise<void>;
  onCreateUser: (name: string, segment: string) => Promise<void>;
  onCreateItem: (data: { title: string; category: string; price: number; tags: string[] }) => Promise<void>;
}) {
  const [rate, setRate] = useState(simulator.rate);
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState<'reset' | 'snapshot' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!metrics) {
    return <div className="analytics-loading">Подключаемся к потоку метрик…</div>;
  }

  const history = metrics.history;
  const epsSeries = history.map((h) => h.eps);
  const p95Series = history.map((h) => h.p95);
  const ctrSeries = history.map((h) => h.ctr);
  const maxCategory = Math.max(1, ...metrics.categories.map((c) => c.events));

  async function doReset() {
    if (!confirmReset) {
      setConfirmReset(true);
      setTimeout(() => setConfirmReset(false), 4000);
      return;
    }
    setBusy('reset');
    setConfirmReset(false);
    try {
      await onReset();
      setNotice('База пересоздана, модели обучены заново');
    } catch (err) {
      setNotice(`Ошибка сброса: ${(err as Error).message}`);
    } finally {
      setBusy(null);
      setTimeout(() => setNotice(null), 5000);
    }
  }

  async function doSnapshot() {
    setBusy('snapshot');
    try {
      await onSnapshot();
      setNotice('Снапшот моделей сохранён в PostgreSQL');
    } catch (err) {
      setNotice(`Ошибка снапшота: ${(err as Error).message}`);
    } finally {
      setBusy(null);
      setTimeout(() => setNotice(null), 4000);
    }
  }

  return (
    <div className="analytics">
      <div className="kpi-grid">
        <StatCard
          label="Поток событий"
          value={metrics.eventsPerSec.toFixed(1)}
          unit="соб./с"
          hint="за 10 с"
          data={epsSeries}
        />
        <StatCard
          label="Задержка p95"
          value={metrics.p95.toFixed(1)}
          unit="мс"
          hint={`p50 ${metrics.p50.toFixed(1)} мс`}
          data={p95Series}
          color="#4dd6ff"
        />
        <StatCard
          label="CTR рекомендаций"
          value={metrics.ctr.toFixed(1)}
          unit="%"
          hint={`${metrics.clicks}/${metrics.impressions} показов`}
          data={ctrSeries}
          color="#ffc94d"
        />
        <StatCard
          label="Онлайн-обучение"
          value={metrics.modelUpdates}
          unit="шагов"
          hint={`loss ${metrics.mfLoss < 0.001 ? '< 0.001' : metrics.mfLoss.toFixed(3)}`}
        />
        <StatCard
          label="Лаг очереди"
          value={metrics.queueLag}
          hint={`батч ${metrics.batchMs.toFixed(1)} мс`}
          color="#ff7aa2"
        />
        <StatCard
          label="Online store"
          value={`${metrics.onlineUsers}/${metrics.onlineItems}`}
          hint="пользователи / товары"
          color="#a8ff4d"
        />
      </div>

      <div className="chart-grid">
        <Panel title="Скорость потока" aside={<span className="unit">событий/с</span>}>
          <Sparkline data={epsSeries} height={110} />
          <div className="chart-foot">
            <span>сейчас {metrics.eventsPerSec.toFixed(1)}</span>
            <span>всего {metrics.eventsTotal.toLocaleString('ru-RU')}</span>
          </div>
        </Panel>
        <Panel title="Задержка рекомендаций" aside={<span className="unit">мс, p95</span>}>
          <Sparkline data={p95Series} height={110} color="#4dd6ff" />
          <div className="chart-foot">
            <span>p50 {metrics.p50.toFixed(1)} мс</span>
            <span>p95 {metrics.p95.toFixed(1)} мс</span>
          </div>
        </Panel>
        <Panel title="CTR" aside={<span className="unit">%</span>}>
          <Sparkline data={ctrSeries} height={110} color="#ffc94d" />
          <div className="chart-foot">
            <span>{metrics.impressions.toLocaleString('ru-RU')} показов</span>
            <span>{metrics.clicks} кликов</span>
          </div>
        </Panel>
      </div>

      <div className="two-col">
        <Panel
          title="Модель"
          aside={<span className="model-version">v{metrics.modelVersion}</span>}
        >
          <div className="model-stats">
            <div>
              <span>BPR-MF</span>
              <b>
                {metrics.mfDim}D · {metrics.modelUpdates.toLocaleString('ru-RU')} шагов
              </b>
            </div>
            <div>
              <span>Loss (EMA)</span>
              <b>{metrics.mfLoss < 0.001 ? '< 0.001' : metrics.mfLoss.toFixed(4)}</b>
            </div>
            <div>
              <span>Снапшот</span>
              <b>каждые 30 с</b>
            </div>
          </div>
          <h3 className="subhead">Веса комбайнера</h3>
          <div className="weights">
            <WeightBar label="MF" value={metrics.combiner.mf} max={1.4} />
            <WeightBar label="Контент" value={metrics.combiner.content} max={1.4} />
            <WeightBar label="Популярность" value={metrics.combiner.popularity} max={1.4} />
            <WeightBar label="Новизна" value={metrics.combiner.novelty} max={1.4} />
            <WeightBar label="Смещение" value={Math.abs(metrics.combiner.bias)} max={1.4} />
          </div>
          <p className="note">
            Веса обновляются онлайн по паре «клик / показ без клика», поэтому меняются на глазах.
          </p>
        </Panel>

        <Panel title="Feature store">
          <div className="store-grid">
            <div className={`store-card ${metrics.redisOk ? 'ok' : 'bad'}`}>
              <span>Redis · online</span>
              <b>{metrics.redisOk ? 'подключён' : 'недоступен'}</b>
              <small>
                {metrics.onlineUsers} профилей · {metrics.onlineItems} товаров
              </small>
            </div>
            <div className={`store-card ${metrics.pgOk ? 'ok' : 'bad'}`}>
              <span>PostgreSQL · offline</span>
              <b>{metrics.pgOk ? 'подключён' : 'недоступен'}</b>
              <small>
                {usage ? `${usage.events.toLocaleString('ru-RU')} событий · ${usage.impressions.toLocaleString('ru-RU')} показов` : '…'}
              </small>
            </div>
          </div>
          <div className="store-rows">
            <div>
              <span>Consumer batch</span>
              <b>{metrics.batchMs.toFixed(2)} мс</b>
            </div>
            <div>
              <span>Лаг группы</span>
              <b>{metrics.queueLag}</b>
            </div>
            <div>
              <span>Uptime</span>
              <b>{Math.floor(metrics.uptimeSec / 60)} мин</b>
            </div>
          </div>
          <div className="sim-control">
            <div>
              <span>Симулятор трафика</span>
              <small>{simulator.enabled ? 'работает' : 'остановлен'}</small>
            </div>
            <div className="sim-actions">
              <input
                type="range"
                min={1}
                max={30}
                value={rate}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  setRate(next);
                  if (simulator.enabled) onSimulator(true, next);
                }}
              />
              <b>{rate}/с</b>
              <button
                type="button"
                className={simulator.enabled ? 'ghost danger' : 'ghost'}
                onClick={() => onSimulator(!simulator.enabled, rate)}
              >
                {simulator.enabled ? 'Остановить' : 'Запустить'}
              </button>
            </div>
          </div>
        </Panel>
      </div>

      <div className="two-col">
        <Panel title="Категории" aside={<span className="unit">события за всё время</span>}>
          <div className="category-bars">
            {metrics.categories.map((cat) => (
              <div className="category-row" key={cat.category}>
                <span>{cat.name}</span>
                <div>
                  <i style={{ width: `${(cat.events / maxCategory) * 100}%` }} />
                </div>
                <b>{cat.events}</b>
              </div>
            ))}
          </div>
        </Panel>

        <Panel
          title="Лента событий"
          aside={<span className="unit">последние {feed.length}</span>}
          className="feed-panel"
        >
          <div className="feed">
            {feed.length === 0 && <div className="feed-empty">Ждём события из потока…</div>}
            {feed.map((event, index) => (
              <div className="feed-row" key={`${event.ts}-${index}`}>
                <span className="feed-time">
                  {new Date(event.ts).toLocaleTimeString('ru-RU')}
                </span>
                <span
                  className="feed-type"
                  style={{ color: EVENT_COLORS[event.type] ?? '#fff' }}
                >
                  {EVENT_LABELS[event.type] ?? event.type}
                </span>
                <span className="feed-user">{event.userName}</span>
                <span className="feed-item">{event.itemTitle}</span>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <Panel title="Данные и операции" className="admin-panel">
        <DataForms
          segments={segments}
          categories={categories}
          onCreateUser={onCreateUser}
          onCreateItem={onCreateItem}
        />
        <div className="admin-actions">
          <button type="button" className="ghost" onClick={doSnapshot} disabled={busy !== null}>
            {busy === 'snapshot' ? 'Сохраняем…' : 'Снапшот модели'}
          </button>
          <button
            type="button"
            className={confirmReset ? 'danger solid' : 'ghost danger'}
            onClick={doReset}
            disabled={busy !== null}
          >
            {busy === 'reset'
              ? 'Пересоздаём…'
              : confirmReset
                ? 'Точно сбросить? Нажмите ещё раз'
                : 'Сбросить данные'}
          </button>
        </div>
        {notice && <div className="notice">{notice}</div>}
      </Panel>
    </div>
  );
}
