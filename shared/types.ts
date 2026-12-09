/**
 * Общие типы для API и фронтенда.
 * Комментарии — по-русски: проект сдаётся как курсовая работа.
 */

export type EventType = 'view' | 'click' | 'cart' | 'like';

export interface CatalogItem {
  id: string;
  title: string;
  category: string;
  categoryName: string;
  brand: string;
  price: number;
  emoji: string;
  tags: string[];
  color: string;
}

export interface UserInfo {
  id: string;
  name: string;
  segment: string;
  avatar: string;
}

export interface CategoryInfo {
  id: string;
  name: string;
  emoji: string;
  color: string;
}

export interface UserProfile {
  userId: string;
  name: string;
  segment: string;
  avatar: string;
  topCategories: Array<{ category: string; name: string; weight: number }>;
  recent: CatalogItem[];
  counters: { views: number; clicks: number; carts: number; likes: number };
  mfNorm: number;
  updatedAt: string;
  source: 'online' | 'offline';
}

export interface ScoreBreakdown {
  mf: number;
  content: number;
  popularity: number;
  novelty: number;
}

export interface RecItem {
  item: CatalogItem;
  score: number;
  reason: string;
  breakdown: ScoreBreakdown;
}

export interface RecommendationResponse {
  userId: string;
  items: RecItem[];
  generatedAt: string;
  latencyMs: number;
  modelVersion: number;
  exploration: boolean;
}

export interface CombinerWeights {
  mf: number;
  content: number;
  popularity: number;
  novelty: number;
  bias: number;
}

export interface Metrics {
  ts: string;
  uptimeSec: number;
  eventsTotal: number;
  eventsPerSec: number;
  queueLag: number;
  batchMs: number;
  p50: number;
  p95: number;
  ctr: number;
  impressions: number;
  clicks: number;
  onlineUsers: number;
  onlineItems: number;
  modelUpdates: number;
  mfLoss: number;
  mfDim: number;
  modelVersion: number;
  combiner: CombinerWeights;
  redisOk: boolean;
  pgOk: boolean;
  simulator: { enabled: boolean; rate: number };
  categories: Array<{ category: string; name: string; events: number }>;
  history: Array<{ ts: number; eps: number; p95: number; ctr: number }>;
}

export interface StreamEvent {
  id?: string;
  ts: number;
  userId: string;
  itemId: string;
  type: EventType;
  source: string;
  sessionId?: string;
}

export interface LiveEvent {
  ts: number;
  userId: string;
  userName: string;
  itemId: string;
  itemTitle: string;
  type: EventType;
  category: string;
}

export interface BootstrapResponse {
  users: UserInfo[];
  segments: string[];
  categories: CategoryInfo[];
  catalog: CatalogItem[];
  model: {
    version: number;
    dim: number;
    updates: number;
    loss: number;
    combiner: CombinerWeights;
  };
  simulator: { enabled: boolean; rate: number };
}
