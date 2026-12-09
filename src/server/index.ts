/** Точка входа: HTTP API, статика и потоковый consumer в одном процессе. */
import http from 'node:http';
import { config } from './config.ts';
import { bootstrap } from './bootstrap.ts';
import { handleApi } from './api.ts';
import { serveStatic } from './static.ts';
import { startConsumer, stopConsumer } from './stream/consumer.ts';
import { metrics } from './metrics.ts';
import { bus } from './bus.ts';
import { closeDb } from './db.ts';
import { redis, redisStream } from './redis.ts';
import { stopSimulator } from './simulator.ts';

try {
  await bootstrap();
  await startConsumer();
} catch (err) {
  console.error('[app] не удалось запустить RecFlow:', (err as Error).message);
  console.error('[app] проверьте инфраструктуру: npm run infra:up');
  process.exit(1);
}

const server = http.createServer((req, res) => {
  const url = req.url ?? '/';
  if (url.startsWith('/api/')) {
    void handleApi(req, res);
    return;
  }
  serveStatic(req, res);
});

await new Promise<void>((resolve) => {
  server.listen(config.port, config.host, resolve);
});

console.log(`\n  RecFlow API  →  http://localhost:${config.port}\n`);

// Раз в секунду рассылаем снимок метрик всем SSE-подписчикам.
const metricsTimer = setInterval(() => {
  void metrics
    .snapshot()
    .then((snapshot) => bus.emit('metrics', snapshot))
    .catch((err) => console.error('[metrics]', (err as Error).message));
}, 1_000);

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[app] остановка (${signal})...`);
  clearInterval(metricsTimer);
  stopSimulator();
  server.close();
  await stopConsumer().catch(() => undefined);
  await closeDb().catch(() => undefined);
  redis.disconnect();
  redisStream.disconnect();
  setTimeout(() => process.exit(0), 500);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
