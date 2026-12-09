/** Постановка события в поток Redis Streams. */
import { config } from '../config.ts';
import { redis } from '../redis.ts';
import { getCatalog } from '../catalog.ts';
import type { EventType } from '../../../shared/types.ts';

export interface IngestInput {
  userId: string;
  itemId: string;
  type: EventType;
  source?: string;
  sessionId?: string;
  ts?: number;
}

export class ValidationError extends Error {}

const ALLOWED: EventType[] = ['view', 'click', 'cart', 'like'];

export async function ingestEvent(input: IngestInput): Promise<string> {
  const catalog = getCatalog();
  if (!catalog.usersById.has(input.userId)) throw new ValidationError('Неизвестный пользователь');
  if (!catalog.byId.has(input.itemId)) throw new ValidationError('Неизвестный товар');
  if (!ALLOWED.includes(input.type)) throw new ValidationError('Неизвестный тип события');

  const id = await redis.xadd(
    config.streamKey,
    'MAXLEN', '~', String(config.streamMaxLen),
    '*',
    'userId', input.userId,
    'itemId', input.itemId,
    'type', input.type,
    'source', input.source ?? 'api',
    'ts', String(input.ts ?? Date.now()),
    'sessionId', input.sessionId ?? '',
  );

  return id ?? '';
}
