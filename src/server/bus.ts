/** Шина серверных событий для SSE-подписчиков. */
import { EventEmitter } from 'node:events';

export const bus = new EventEmitter();
bus.setMaxListeners(200);
