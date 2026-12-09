/** Обёртки над HTTP API. */
import type {
  BootstrapResponse,
  CatalogItem,
  EventType,
  Metrics,
  RecommendationResponse,
  UserProfile,
  LiveEvent,
  UserInfo,
} from '../shared/types.ts';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(body.error ?? `Ошибка ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  bootstrap: () => request<BootstrapResponse>('/bootstrap'),
  metrics: () => request<Metrics>('/metrics'),
  recommendations: (userId: string, k = 8) =>
    request<RecommendationResponse>(`/recommendations?userId=${encodeURIComponent(userId)}&k=${k}`),
  profile: (userId: string) =>
    request<UserProfile>(`/users/${encodeURIComponent(userId)}/profile`),
  sendEvent: (userId: string, itemId: string, type: EventType) =>
    request<{ accepted: boolean; streamId: string }>('/events', {
      method: 'POST',
      body: JSON.stringify({ userId, itemId, type }),
    }),
  simulator: (enabled: boolean, rate: number) =>
    request<{ enabled: boolean; rate: number }>('/simulator', {
      method: 'POST',
      body: JSON.stringify({ enabled, rate }),
    }),
  reset: () => request<{ reset: boolean; replayed: number }>('/admin/reset', { method: 'POST' }),
  snapshot: () => request<{ saved: boolean }>('/admin/snapshot', { method: 'POST' }),
  usage: () => request<{ events: number; impressions: number }>('/usage'),
  createUser: (name: string, segment: string) =>
    request<{ user: UserInfo }>('/users', {
      method: 'POST',
      body: JSON.stringify({ name, segment }),
    }),
  createItem: (data: { title: string; category: string; price: number; tags: string[] }) =>
    request<{ item: CatalogItem }>('/items', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
};

export type { CatalogItem, LiveEvent };
