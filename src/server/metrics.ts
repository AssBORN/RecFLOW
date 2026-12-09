/**
 * Метрики реального времени: скорость потока, задержки, CTR,
 * состояние online feature store и модели.
 */
import type { Metrics } from '../../shared/types.ts';
import { dbHealthy } from './db.ts';
import { redisHealthy } from './redis.ts';
import { onlineStore } from './features/onlineStore.ts';
import { getCatalog } from './catalog.ts';
import { combiner, currentModelVersion, mf } from './ml/runtime.ts';

const LATENCY_WINDOW = 800;
const RATE_WINDOW_SEC = 10;
const HISTORY_LIMIT = 180;

export class MetricsCollector {
  readonly startedAt = Date.now();
  eventsTotal = 0;
  byType: Record<string, number> = { view: 0, click: 0, cart: 0, like: 0 };
  byCategory = new Map<string, number>();
  impressions = 0;
  clicks = 0;
  lastBatchMs = 0;
  queueLag = 0;
  errors = 0;
  processedTotal = 0;
  simulatorEnabled = false;
  simulatorRate = 6;

  private latencies: number[] = [];
  private rateBuckets = new Map<number, number>();
  private history: Array<{ ts: number; eps: number; p95: number; ctr: number }> = [];

  recordIngest(type: string, category: string): void {
    this.eventsTotal += 1;
    this.byType[type] = (this.byType[type] ?? 0) + 1;
    this.byCategory.set(category, (this.byCategory.get(category) ?? 0) + 1);
    const sec = Math.floor(Date.now() / 1000);
    this.rateBuckets.set(sec, (this.rateBuckets.get(sec) ?? 0) + 1);
  }

  recordRecommend(latencyMs: number): void {
    this.latencies.push(latencyMs);
    if (this.latencies.length > LATENCY_WINDOW) this.latencies.shift();
  }

  recordImpressions(count: number): void {
    this.impressions += count;
  }

  recordImpressionClick(): void {
    this.clicks += 1;
  }

  recordBatch(ms: number): void {
    this.lastBatchMs = Number(ms.toFixed(2));
    this.processedTotal += 1;
  }

  recordError(): void {
    this.errors += 1;
  }

  eventsPerSec(): number {
    const now = Math.floor(Date.now() / 1000);
    let sum = 0;
    for (const [sec, count] of this.rateBuckets) {
      if (now - sec <= RATE_WINDOW_SEC) sum += count;
      else this.rateBuckets.delete(sec);
    }
    return Number((sum / RATE_WINDOW_SEC).toFixed(2));
  }

  percentile(p: number): number {
    if (this.latencies.length === 0) return 0;
    const sorted = [...this.latencies].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
    return Number(sorted[idx].toFixed(2));
  }

  private pushHistory(eps: number, p95: number, ctr: number): void {
    const now = Date.now();
    const last = this.history[this.history.length - 1];
    if (last && now - last.ts < 900) return;
    this.history.push({ ts: now, eps, p95, ctr });
    if (this.history.length > HISTORY_LIMIT) this.history.shift();
  }

  async snapshot(): Promise<Metrics> {
    const [size, redisOk, pgOk] = await Promise.all([
      onlineStore.size(),
      redisHealthy(),
      dbHealthy(),
    ]);

    const eps = this.eventsPerSec();
    const p50 = this.percentile(50);
    const p95 = this.percentile(95);
    const ctr = this.impressions > 0 ? this.clicks / this.impressions : 0;
    this.pushHistory(eps, p95, ctr);

    const catalog = getCatalog();
    const categories = catalog.categories
      .map((cat) => ({
        category: cat.id,
        name: cat.name,
        events: this.byCategory.get(cat.id) ?? 0,
      }))
      .sort((a, b) => b.events - a.events);

    return {
      ts: new Date().toISOString(),
      uptimeSec: Math.round((Date.now() - this.startedAt) / 1000),
      eventsTotal: this.eventsTotal,
      eventsPerSec: eps,
      queueLag: this.queueLag,
      batchMs: this.lastBatchMs,
      p50,
      p95,
      ctr: Number((ctr * 100).toFixed(2)),
      impressions: this.impressions,
      clicks: this.clicks,
      onlineUsers: size.users,
      onlineItems: size.items,
      modelUpdates: mf.updates,
      mfLoss: Number(mf.lossEma.toFixed(4)),
      mfDim: mf.dim,
      modelVersion: currentModelVersion(),
      combiner: combiner.asObject(),
      redisOk,
      pgOk,
      simulator: { enabled: this.simulatorEnabled, rate: this.simulatorRate },
      categories,
      history: [...this.history],
    };
  }
}

export const metrics = new MetricsCollector();
