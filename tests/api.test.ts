/**
 * Интеграционные испытания HTTP API.
 *
 * Поднимается отдельный экземпляр приложения на порту 8901 с собственной
 * базой recflow_test и отдельной БД Redis (index 1), поэтому рабочие данные
 * и метрики демо-стенда не затрагиваются.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import pg from 'pg';
import { Redis } from 'ioredis';

const PORT = 8901;
const BASE = `http://127.0.0.1:${PORT}`;
const DB_URL = 'postgres://recflow:recflow@localhost:55432/recflow_test';
const ADMIN_URL = 'postgres://recflow:recflow@localhost:55432/postgres';
const REDIS_URL = 'redis://localhost:56379/1';

let child: ChildProcess | null = null;
let serverLog = '';

async function ensureDatabase(): Promise<void> {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname = 'recflow_test'");
  if ((exists.rowCount ?? 0) === 0) {
    await admin.query('CREATE DATABASE recflow_test');
  }
  await admin.end();

  const db = new pg.Client({ connectionString: DB_URL });
  await db.connect();
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await db.end();

  const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: 2 });
  await redis.flushdb();
  redis.disconnect();
}

async function waitForHealth(timeoutMs = 90_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (child && child.exitCode !== null) {
      throw new Error(`Сервер завершился с кодом ${child.exitCode}\n${serverLog}`);
    }
    try {
      const response = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1_500) });
      if (response.ok) {
        const body = (await response.json()) as { ok: boolean };
        if (body.ok) return;
      }
    } catch {
      // сервер ещё поднимается
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error(`Сервер не поднялся за ${timeoutMs} мс\n${serverLog}`);
}

async function stopServer(): Promise<void> {
  if (!child) return;
  const proc = child;
  proc.kill('SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 1_200));
  if (proc.exitCode === null && proc.pid) {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(proc.pid), '/F']);
    } else {
      proc.kill('SIGKILL');
    }
  }
  child = null;
}

async function api<T>(path: string, init?: RequestInit): Promise<{ status: number; body: T }> {
  const response = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const body = (await response.json()) as T;
  return { status: response.status, body };
}

async function waitForMetrics(
  predicate: (metrics: Metrics) => boolean,
  timeoutMs = 8_000,
): Promise<Metrics> {
  const started = Date.now();
  let last: Metrics | null = null;
  while (Date.now() - started < timeoutMs) {
    const { body } = await api<Metrics>('/api/metrics');
    last = body;
    if (predicate(body)) return body;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Метрики не достигли условия. Последние: ${JSON.stringify(last)}`);
}

interface Metrics {
  eventsTotal: number;
  onlineUsers: number;
  onlineItems: number;
  p95: number;
}

interface Bootstrap {
  users: Array<{ id: string; name: string; segment: string }>;
  segments: string[];
  categories: Array<{ id: string; name: string }>;
  catalog: Array<{ id: string; title: string; category: string }>;
  model: { dim: number; updates: number };
}

interface Recs {
  userId: string;
  items: Array<{
    item: { id: string; title: string; category: string };
    score: number;
    reason: string;
    breakdown: Record<string, number>;
  }>;
  latencyMs: number;
}

async function startServer(): Promise<void> {
  serverLog = '';
  child = spawn(process.execPath, ['src/server/index.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(PORT),
      DATABASE_URL: DB_URL,
      REDIS_URL,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.on('data', (chunk) => {
    serverLog += String(chunk);
  });
  child.stderr?.on('data', (chunk) => {
    serverLog += String(chunk);
  });
  await waitForHealth();
}

before(async () => {
  await ensureDatabase();
  await startServer();
});

after(async () => {
  await stopServer();
});

test('GET /api/health — сервис и хранилища доступны', async () => {
  const { status, body } = await api<{ ok: boolean; redis: boolean; postgres: boolean }>('/api/health');
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.redis, true);
  assert.equal(body.postgres, true);
});

test('GET /api/bootstrap — каталог, пользователи и модель загружены', async () => {
  const { status, body } = await api<Bootstrap>('/api/bootstrap');
  assert.equal(status, 200);
  assert.ok(body.users.length >= 24);
  assert.ok(body.segments.length >= 5);
  assert.ok(body.catalog.length >= 178);
  assert.equal(body.model.dim, 16);
  assert.ok(body.model.updates > 0, 'модель должна обучиться на истории');
});

test('POST /api/events — валидация некорректных данных', async () => {
  const empty = await api('/api/events', { method: 'POST', body: '{}' });
  assert.equal(empty.status, 400);

  const badType = await api('/api/events', {
    method: 'POST',
    body: JSON.stringify({ userId: 'u_01', itemId: 'it_smartphones_01', type: 'hack' }),
  });
  assert.equal(badType.status, 400);

  const badUser = await api('/api/events', {
    method: 'POST',
    body: JSON.stringify({ userId: 'no_such_user', itemId: 'it_smartphones_01', type: 'view' }),
  });
  assert.equal(badUser.status, 400);

  const badItem = await api('/api/events', {
    method: 'POST',
    body: JSON.stringify({ userId: 'u_01', itemId: 'no_such_item', type: 'view' }),
  });
  assert.equal(badItem.status, 400);
});

test('Поток событий доходит до consumer и обновляет метрики', async () => {
  const beforeMetrics = await api<Metrics>('/api/metrics');
  const start = beforeMetrics.body.eventsTotal;

  for (const [itemId, type] of [
    ['it_smartphones_01', 'view'],
    ['it_smartphones_02', 'click'],
    ['it_smartphones_03', 'cart'],
  ] as const) {
    const { status, body } = await api<{ accepted: boolean; streamId: string }>('/api/events', {
      method: 'POST',
      body: JSON.stringify({ userId: 'u_01', itemId, type }),
    });
    assert.equal(status, 202);
    assert.equal(body.accepted, true);
    assert.ok(body.streamId.length > 0, 'событие должно получить id в потоке');
  }

  const metrics = await waitForMetrics((value) => value.eventsTotal >= start + 3);
  assert.ok(metrics.onlineUsers >= 24);
  assert.ok(metrics.onlineItems >= 178);
});

test('GET /api/recommendations — top-K с объяснением и задержкой', async () => {
  const { status, body } = await api<Recs>('/api/recommendations?userId=u_02&k=6');
  assert.equal(status, 200);
  assert.equal(body.items.length, 6);
  assert.equal(new Set(body.items.map((entry) => entry.item.id)).size, 6);
  const categoryCounts = new Map<string, number>();
  for (const entry of body.items) {
    categoryCounts.set(entry.item.category, (categoryCounts.get(entry.item.category) ?? 0) + 1);
  }
  assert.ok(categoryCounts.size >= 3, 'выдача должна включать разные категории');
  assert.ok([...categoryCounts.values()].every((count) => count <= 2));
  for (const entry of body.items) {
    assert.ok(entry.score > 0 && entry.score <= 100);
    assert.ok(entry.reason.length > 0);
    for (const key of ['mf', 'content', 'popularity', 'novelty']) {
      assert.ok(typeof entry.breakdown[key] === 'number');
    }
  }
  assert.ok(body.latencyMs < 200, `выдача должна укладываться в 200 мс, получено ${body.latencyMs}`);
});

test('POST /api/users — новый профиль работает с холодного старта', async () => {
  const created = await api<{ user: { id: string; name: string; segment: string } }>('/api/users', {
    method: 'POST',
    body: JSON.stringify({ name: 'Тестовый Пользователь', segment: 'Геймер' }),
  });
  assert.equal(created.status, 201);
  assert.match(created.body.user.id, /^u_\d+$/);
  assert.equal(created.body.user.segment, 'Геймер');

  const recs = await api<Recs>(`/api/recommendations?userId=${created.body.user.id}&k=5`);
  assert.equal(recs.status, 200);
  assert.equal(recs.body.items.length, 5);

  const invalid = await api('/api/users', {
    method: 'POST',
    body: JSON.stringify({ name: 'A', segment: 'Геймер' }),
  });
  assert.equal(invalid.status, 400);

  const badSegment = await api('/api/users', {
    method: 'POST',
    body: JSON.stringify({ name: 'Иван Тестов', segment: 'Космонавт' }),
  });
  assert.equal(badSegment.status, 400);
});

test('POST /api/items — товар появляется в каталоге и выдаче', async () => {
  const created = await api<{ item: { id: string; title: string; category: string } }>('/api/items', {
    method: 'POST',
    body: JSON.stringify({
      title: 'Тестовый Гаджет',
      category: 'smartphones',
      price: 12_345,
      tags: ['тест', 'новинка'],
    }),
  });
  assert.equal(created.status, 201);
  assert.match(created.body.item.id, /^it_custom_\d+$/);

  const catalog = await api<{ items: Array<{ id: string; title: string }> }>(
    '/api/catalog?q=Тестовый',
  );
  assert.equal(catalog.status, 200);
  assert.ok(catalog.body.items.some((entry) => entry.id === created.body.item.id));

  const badPrice = await api('/api/items', {
    method: 'POST',
    body: JSON.stringify({ title: 'Брак', category: 'smartphones', price: -5 }),
  });
  assert.equal(badPrice.status, 400);

  const badCategory = await api('/api/items', {
    method: 'POST',
    body: JSON.stringify({ title: 'Брак', category: 'no-such-category', price: 100 }),
  });
  assert.equal(badCategory.status, 400);
});

test('GET /api/stream — SSE отдаёт приветствие и рекомендации', async () => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6_000);
  try {
    const response = await fetch(`${BASE}/api/stream?userId=u_01`, {
      signal: controller.signal,
      headers: { Accept: 'text/event-stream' },
    });
    assert.equal(response.status, 200);
    assert.ok(response.body, 'у ответа должен быть поток');

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    while (!text.includes('event: hello') || !text.includes('event: recommendations')) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if (text.length > 64_000) break;
    }
    assert.ok(text.includes('event: hello'), 'ожидалось событие hello');
    assert.ok(text.includes('event: recommendations'), 'ожидались рекомендации');
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
});

test('POST /api/admin/snapshot — модель сохраняется', async () => {
  const { status, body } = await api<{ saved: boolean }>('/api/admin/snapshot', { method: 'POST' });
  assert.equal(status, 200);
  assert.equal(body.saved, true);
});

test('Новые действия персонализируют выдачу двух независимых профилей', async (t) => {
  const { body: boot } = await api<Bootstrap>('/api/bootstrap');
  const results: Array<{ category: string; ids: string[] }> = [];
  for (const category of ['headphones', 'cameras']) {
    const created = await api<{ user: { id: string } }>('/api/users', {
      method: 'POST', body: JSON.stringify({ name: `Проверка ${category}`, segment: 'Техноэнтузиаст' }),
    });
    assert.equal(created.status, 201);
    const userId = created.body.user.id;
    const before = await api<Recs>(`/api/recommendations?userId=${userId}`);
    assert.ok(before.body.items.every((entry) => entry.breakdown.mf === 0 && entry.breakdown.content === 0));
    assert.ok(before.body.items.every((entry) => !entry.reason.includes('историю')));
    const interacted = boot.catalog.filter((item) => item.category === category).slice(0, 3);
    for (let i = 0; i < 30; i += 1) {
      const response = await api('/api/events', {
        method: 'POST', body: JSON.stringify({ userId, itemId: interacted[i % interacted.length].id, type: 'like' }),
      });
      assert.equal(response.status, 202);
    }
    let features: { online: { likes: number }; offline: { events: string } | null } | undefined;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      features = (await api<typeof features>(`/api/features/${userId}`)).body;
      if (features?.online.likes === 30 && Number(features.offline?.events) === 30) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(features?.online.likes, 30);
    assert.equal(Number(features?.offline?.events), 30);
    const after = await api<Recs>(`/api/recommendations?userId=${userId}`);
    const relevant = after.body.items.filter((entry) => entry.item.category === category);
    assert.ok(relevant.length > 0, `после действий появились товары категории ${category}`);
    assert.ok(relevant.every((entry) => entry.breakdown.content >= 0.72));
    assert.ok(after.body.items.every((entry) => !interacted.some((item) => item.id === entry.item.id)));
    assert.notDeepEqual(after.body.items.map((entry) => entry.item.id), before.body.items.map((entry) => entry.item.id));
    const profile = await api<{ topCategories: Array<{ category: string }> }>(`/api/users/${userId}/profile`);
    assert.equal(profile.body.topCategories[0].category, category);
    results.push({ category, ids: after.body.items.map((entry) => entry.item.id) });
    t.diagnostic(`${category}: ${relevant.length} товаров в top-8, online/offline по 30 действий`);
  }
  assert.notDeepEqual(results[0].ids, results[1].ids);
});

test('SSE пересылает обновленную выдачу после действия пользователя', async () => {
  const userId = 'u_01';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${BASE}/api/stream?userId=${userId}`, { signal: controller.signal });
    assert.ok(response.body);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const nextRecommendations = async (): Promise<Recs> => {
      while (true) {
        const end = buffer.indexOf('\n\n');
        if (end >= 0) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (frame.startsWith('event: recommendations\n')) {
            return JSON.parse(frame.split('\ndata: ')[1]) as Recs;
          }
          continue;
        }
        const { value, done } = await reader.read();
        assert.ok(!done, 'соединение закрылось до обновления');
        buffer += decoder.decode(value, { stream: true });
      }
    };
    const initial = await nextRecommendations();
    const clickedId = initial.items[0].item.id;
    const sentAt = Date.now();
    const sent = await api('/api/events', {
      method: 'POST', body: JSON.stringify({ userId, itemId: clickedId, type: 'click' }),
    });
    assert.equal(sent.status, 202);
    const updated = await nextRecommendations();
    assert.equal(updated.userId, userId);
    assert.equal(updated.items.length, 8);
    assert.ok(updated.items.every((entry) => entry.item.id !== clickedId));
    assert.ok(Date.now() - sentAt < 5000, 'обновление пришло за пять секунд');
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
});

test('API рекомендаций проверяет k и неизвестного пользователя', async () => {
  for (const k of ['abc', 'NaN', 'Infinity', '1.5', '', ' ']) {
    const response = await api(`/api/recommendations?userId=u_01&k=${encodeURIComponent(k)}`);
    assert.equal(response.status, 400, `некорректный k=${JSON.stringify(k)}`);
  }
  for (const [k, size] of [[-1, 1], [1, 1], [24, 24], [100, 24]]) {
    const response = await api<Recs>(`/api/recommendations?userId=u_01&k=${k}`);
    assert.equal(response.status, 200);
    assert.equal(response.body.items.length, size);
  }
  const missing = await api('/api/recommendations');
  assert.equal(missing.status, 400);
  const unknown = await api('/api/recommendations?userId=does_not_exist');
  assert.equal(unknown.status, 404);
});

test('Симулятор запускает поток и прекращает генерацию после выключения', async () => {
  const before = await api<Metrics>('/api/metrics');
  try {
    const start = await api<{ enabled: boolean; rate: number }>('/api/simulator', {
      method: 'POST', body: JSON.stringify({ enabled: true, rate: 12 }),
    });
    assert.equal(start.status, 200);
    assert.equal(start.body.enabled, true);
    const running = await waitForMetrics((value) => value.eventsTotal >= before.body.eventsTotal + 12);
    assert.ok(running.onlineUsers >= 24);
  } finally {
    await api('/api/simulator', { method: 'POST', body: JSON.stringify({ enabled: false }) });
  }
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const stopped = await api<Metrics>('/api/metrics');
  await new Promise((resolve) => setTimeout(resolve, 700));
  const later = await api<Metrics>('/api/metrics');
  assert.equal(later.body.eventsTotal, stopped.body.eventsTotal);
});

test('После перезапуска MF продолжает обучаться, а не только увеличивает счетчик', async () => {
  const { body: boot } = await api<Bootstrap>('/api/bootstrap');
  const itemId = boot.catalog[0].id;
  const userId = boot.users[0].id;
  await api('/api/admin/snapshot', { method: 'POST' });
  const db = new pg.Client({ connectionString: DB_URL });
  await db.connect();
  try {
    const before = (await db.query("SELECT payload FROM model_state WHERE key = 'mf'")).rows[0].payload;
    const oldItem = before.items.find((entry: [string, number[], number]) => entry[0] === itemId);
    assert.ok(oldItem);
    await stopServer();
    await startServer();
    const baseline = (await api<Metrics>('/api/metrics')).body.eventsTotal;
    const sent = await api('/api/events', {
      method: 'POST', body: JSON.stringify({ userId, itemId, type: 'like' }),
    });
    assert.equal(sent.status, 202);
    await waitForMetrics((metrics) => metrics.eventsTotal >= baseline + 1);
    await api('/api/admin/snapshot', { method: 'POST' });
    const after = (await db.query("SELECT payload FROM model_state WHERE key = 'mf'")).rows[0].payload;
    const newItem = after.items.find((entry: [string, number[], number]) => entry[0] === itemId);
    assert.equal(after.updates, before.updates + 1);
    assert.notDeepEqual(newItem[1], oldItem[1], 'факторы товара должны измениться после нового события');
    assert.notEqual(newItem[2], oldItem[2], 'смещение позитивного товара должно обновиться');
  } finally {
    await db.end();
  }
});
