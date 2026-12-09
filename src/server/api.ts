/** HTTP API сервиса RecFlow. */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { BootstrapResponse, EventType } from '../../shared/types.ts';
import { config } from './config.ts';
import { dbHealthy, one } from './db.ts';
import { redisHealthy } from './redis.ts';
import { getCatalog, loadCatalog } from './catalog.ts';
import { onlineStore } from './features/onlineStore.ts';
import { recommend, getUserProfile } from './ml/recommender.ts';
import { combiner } from './ml/combiner.ts';
import { ingestEvent, ValidationError } from './stream/ingest.ts';
import { metrics } from './metrics.ts';
import { bus } from './bus.ts';
import { simulatorState, startSimulator, stopSimulator } from './simulator.ts';
import { resetAll } from './seed.ts';
import { SEGMENT_NAMES } from './seedData.ts';
import { createItem } from './items.ts';
import { createUser, InputError } from './users.ts';
import { saveModels } from './ml/persist.ts';
import { resetModels, mf, currentModelVersion } from './ml/runtime.ts';
import { replayHistory } from './bootstrap.ts';

const MAX_BODY = 128 * 1024;

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new ValidationError('Слишком большое тело запроса'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new ValidationError('Некорректный JSON'));
      }
    });
    req.on('error', reject);
  });
}

/** SSE: метрики, живая лента событий и мгновенное обновление рекомендаций. */
function handleStream(req: IncomingMessage, res: ServerResponse, userId: string): void {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  const send = (event: string, data: unknown): void => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  send('hello', { userId, serverTime: Date.now() });

  const onMetrics = (snapshot: unknown) => send('metrics', snapshot);
  const onLive = (event: { userId?: string }) => {
    send('event', event);
    if (event.userId === userId) scheduleRefresh();
  };

  let timer: NodeJS.Timeout | null = null;
  const scheduleRefresh = (): void => {
    if (timer) return;
    timer = setTimeout(async () => {
      timer = null;
      try {
        const response = await recommend(userId, 8);
        send('recommendations', response);
      } catch {
        // соединение могло закрыться — не страшно
      }
    }, 700);
  };

  bus.on('metrics', onMetrics);
  bus.on('live:event', onLive);

  void recommend(userId, 8)
    .then((response) => send('recommendations', response))
    .catch(() => undefined);

  const heartbeat = setInterval(() => res.write(': ping\n\n'), 15_000);

  const cleanup = (): void => {
    clearInterval(heartbeat);
    if (timer) clearTimeout(timer);
    bus.off('metrics', onMetrics);
    bus.off('live:event', onLive);
  };

  req.on('close', cleanup);
  req.on('error', cleanup);
}

export async function handleApi(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const path = url.pathname;
  const method = req.method ?? 'GET';

  try {
    if (path === '/api/health' && method === 'GET') {
      const [redisOk, pgOk] = await Promise.all([redisHealthy(), dbHealthy()]);
      sendJson(res, 200, { ok: redisOk && pgOk, redis: redisOk, postgres: pgOk, uptimeSec: Math.round(process.uptime()) });
      return true;
    }

    if (path === '/api/bootstrap' && method === 'GET') {
      const catalog = getCatalog();
      const body: BootstrapResponse = {
        users: catalog.users,
        segments: SEGMENT_NAMES,
        categories: catalog.categories,
        catalog: catalog.items,
        model: {
          version: currentModelVersion(),
          dim: mf.dim,
          updates: mf.updates,
          loss: Number(mf.lossEma.toFixed(4)),
          combiner: combiner.asObject(),
        },
        simulator: simulatorState(),
      };
      sendJson(res, 200, body);
      return true;
    }

    if (path === '/api/catalog' && method === 'GET') {
      const category = url.searchParams.get('category');
      const q = (url.searchParams.get('q') ?? '').toLowerCase().trim();
      let items = getCatalog().items;
      if (category) items = items.filter((item) => item.category === category);
      if (q) {
        items = items.filter(
          (item) =>
            item.title.toLowerCase().includes(q) ||
            item.brand.toLowerCase().includes(q) ||
            item.tags.some((tag) => tag.toLowerCase().includes(q)),
        );
      }
      sendJson(res, 200, { items, total: items.length });
      return true;
    }

    if (path === '/api/users' && method === 'GET') {
      sendJson(res, 200, { users: getCatalog().users });
      return true;
    }

    if (path === '/api/users' && method === 'POST') {
      const body = (await readBody(req)) as { name?: string; segment?: string };
      const user = await createUser(body);
      sendJson(res, 201, { user });
      return true;
    }

    if (path === '/api/items' && method === 'POST') {
      const body = (await readBody(req)) as {
        title?: string;
        category?: string;
        price?: number | string;
        brand?: string;
        tags?: string[];
      };
      const item = await createItem(body);
      sendJson(res, 201, { item });
      return true;
    }

    const profileMatch = path.match(/^\/api\/users\/([\w-]+)\/profile$/);
    if (profileMatch && method === 'GET') {
      sendJson(res, 200, await getUserProfile(profileMatch[1]));
      return true;
    }

    const featuresMatch = path.match(/^\/api\/features\/([\w-]+)$/);
    if (featuresMatch && method === 'GET') {
      const userId = featuresMatch[1];
      const online = await onlineStore.getUser(userId);
      const offline = await one(
        'SELECT updated_at, events, payload FROM user_features WHERE user_id = $1',
        [userId],
      );
      sendJson(res, 200, { online, offline });
      return true;
    }

    if (path === '/api/recommendations' && method === 'GET') {
      const userId = url.searchParams.get('userId');
      if (!userId) {
        sendJson(res, 400, { error: 'Параметр userId обязателен' });
        return true;
      }
      const requestedK = url.searchParams.get('k');
      const parsedK = requestedK === null ? 8 : Number(requestedK);
      if ((requestedK !== null && requestedK.trim() === '') || !Number.isFinite(parsedK) || !Number.isInteger(parsedK)) {
        sendJson(res, 400, { error: 'Параметр k должен быть целым числом' });
        return true;
      }
      if (!getCatalog().usersById.has(userId)) {
        sendJson(res, 404, { error: 'Пользователь не найден' });
        return true;
      }
      const k = Math.max(1, Math.min(24, parsedK));
      sendJson(res, 200, await recommend(userId, k));
      return true;
    }

    if (path === '/api/events' && method === 'POST') {
      const body = (await readBody(req)) as { userId?: string; itemId?: string; type?: string };
      if (!body.userId || !body.itemId || !body.type) {
        sendJson(res, 400, { error: 'Нужны поля userId, itemId, type' });
        return true;
      }
      const id = await ingestEvent({
        userId: body.userId,
        itemId: body.itemId,
        type: body.type as EventType,
        source: 'ui',
      });
      sendJson(res, 202, { accepted: true, streamId: id });
      return true;
    }

    if (path === '/api/metrics' && method === 'GET') {
      sendJson(res, 200, await metrics.snapshot());
      return true;
    }

    if (path === '/api/stream' && method === 'GET') {
      const userId = url.searchParams.get('userId');
      if (!userId) {
        sendJson(res, 400, { error: 'Параметр userId обязателен' });
        return true;
      }
      handleStream(req, res, userId);
      return true;
    }

    if (path === '/api/simulator' && method === 'POST') {
      const body = (await readBody(req)) as { enabled?: boolean; rate?: number };
      if (body.enabled) startSimulator(Number(body.rate ?? 6));
      else stopSimulator();
      sendJson(res, 200, simulatorState());
      return true;
    }

    if (path === '/api/admin/snapshot' && method === 'POST') {
      await saveModels();
      sendJson(res, 200, { saved: true });
      return true;
    }

    if (path === '/api/admin/reset' && method === 'POST') {
      await resetAll();
      await loadCatalog();
      resetModels();
      mf.setItems(getCatalog().items.map((item) => item.id));
      onlineStore.clearCache();
      const replayed = await replayHistory(4_000, true);
      await saveModels();
      sendJson(res, 200, { reset: true, replayed });
      return true;
    }

    if (path === '/api/usage' && method === 'GET') {
      const row = await one<{ count: string }>('SELECT count(*)::text AS count FROM events');
      const impressions = await one<{ count: string }>('SELECT count(*)::text AS count FROM impressions');
      sendJson(res, 200, { events: Number(row?.count ?? 0), impressions: Number(impressions?.count ?? 0) });
      return true;
    }

    sendJson(res, 404, { error: 'Маршрут не найден' });
    return true;
  } catch (err) {
    const message = (err as Error).message ?? 'Внутренняя ошибка';
    const status = err instanceof ValidationError || err instanceof InputError ? 400 : 500;
    if (status === 500) console.error('[api]', path, message);
    if (!res.headersSent) sendJson(res, status, { error: message });
    return true;
  }
}

export { config };
