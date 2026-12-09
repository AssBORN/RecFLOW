/** CLI: наполнение/сброс базы. Запуск: npm run seed | npm run reset */
import { closeDb, initDb } from './db.ts';
import { redis } from './redis.ts';
import { resetAll, seedAll } from './seed.ts';

const reset = process.argv.includes('--reset');

try {
  await initDb();
  if (reset) await resetAll();
  else await seedAll();
  console.log(reset ? '[seed] база сброшена и заполнена' : '[seed] готово');
} catch (err) {
  console.error('[seed] ошибка:', err);
  process.exitCode = 1;
} finally {
  await closeDb();
  redis.disconnect();
}
