/**
 * Создание пользователей из интерфейса.
 * Позволяет работать с произвольными данными, а не только с демо-набором:
 * новый профиль сразу доступен рекомендательному сервису (холодный старт).
 */
import type { UserInfo } from '../../shared/types.ts';
import { query } from './db.ts';
import { getCatalog } from './catalog.ts';
import { SEGMENT_NAMES } from './seedData.ts';

export class InputError extends Error {}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

export async function createUser(input: { name?: string; segment?: string }): Promise<UserInfo> {
  const name = (input.name ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 60) {
    throw new InputError('Имя должно содержать от 2 до 60 символов');
  }

  const segment = input.segment?.trim() || SEGMENT_NAMES[0];
  if (!SEGMENT_NAMES.includes(segment)) {
    throw new InputError(`Неизвестный сегмент. Допустимые: ${SEGMENT_NAMES.join(', ')}`);
  }

  const catalog = getCatalog();
  const maxIndex = catalog.users.reduce((max, user) => {
    const match = /^u_(\d+)$/.exec(user.id);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);

  const id = `u_${String(maxIndex + 1).padStart(2, '0')}`;
  if (catalog.usersById.has(id)) {
    throw new InputError('Не удалось выделить идентификатор, повторите попытку');
  }

  const user: UserInfo = { id, name, segment, avatar: initials(name) };

  await query(
    `INSERT INTO users (id, name, segment, avatar) VALUES ($1, $2, $3, $4)
     ON CONFLICT (id) DO NOTHING`,
    [id, user.name, user.segment, user.avatar],
  );

  catalog.users.push(user);
  catalog.usersById.set(id, user);
  return user;
}
