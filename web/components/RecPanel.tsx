/** Панель рекомендаций, обновляемая по SSE. */
import type { CatalogItem, RecommendationResponse } from '../../shared/types.ts';

const priceFormat = new Intl.NumberFormat('ru-RU');

const BREAKDOWN_LABELS: Array<[keyof RecommendationResponse['items'][number]['breakdown'], string]> = [
  ['mf', 'MF'],
  ['content', 'Контент'],
  ['popularity', 'Популярность'],
  ['novelty', 'Новизна'],
];

export function RecPanel({
  recs,
  onSelect,
}: {
  recs: RecommendationResponse | null;
  onSelect: (item: CatalogItem) => void;
}) {
  return (
    <aside className="rec-panel">
      <header className="rec-head">
        <div>
          <h2>Рекомендации</h2>
          <p>персонально, в реальном времени</p>
        </div>
        {recs && (
          <div className="rec-meta">
            <span>{recs.latencyMs.toFixed(1)} мс</span>
            <span>v{recs.modelVersion}</span>
          </div>
        )}
      </header>

      {!recs && (
        <div className="rec-list">
          {Array.from({ length: 6 }).map((_, index) => (
            <div className="rec-card skeleton" key={index} style={{ height: 84 }} />
          ))}
        </div>
      )}

      {recs && (
        <>
          {recs.exploration && (
            <div className="rec-explore">ε-greedy: добавлен новый вариант для сбора сигнала</div>
          )}
          <div className="rec-list">
            {recs.items.map((entry, index) => (
              <article
                className="rec-card"
                key={entry.item.id}
                onClick={() => onSelect(entry.item)}
                style={{ ['--accent' as string]: entry.item.color }}
              >
                <span className="rec-rank">{index + 1}</span>
                <span className="rec-emoji">{entry.item.emoji}</span>
                <div className="rec-body">
                  <div className="rec-title-row">
                    <h3>{entry.item.title}</h3>
                    <span className="rec-score">{entry.score.toFixed(1)}</span>
                  </div>
                  <div className="rec-reason">{entry.reason}</div>
                  <div className="rec-bars">
                    {BREAKDOWN_LABELS.map(([key, label]) => (
                      <span className="rec-bar" key={key} title={`${label}: ${Math.round(entry.breakdown[key] * 100)}%`}>
                        <i style={{ width: `${Math.round(entry.breakdown[key] * 100)}%` }} />
                      </span>
                    ))}
                    <span className="rec-price">{priceFormat.format(entry.item.price)} ₽</span>
                  </div>
                </div>
              </article>
            ))}
          </div>
          <footer className="rec-foot">
            <span className="rec-generated">
              обновлено {new Date(recs.generatedAt).toLocaleTimeString('ru-RU')}
            </span>
            <span className="rec-hint">клик по карточке — сигнал в поток</span>
          </footer>
        </>
      )}
    </aside>
  );
}
