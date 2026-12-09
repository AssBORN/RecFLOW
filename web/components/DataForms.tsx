/** Формы добавления пользователя и товара — универсальность без правки кода. */
import { useState } from 'react';
import type { CategoryInfo } from '../../shared/types.ts';

export function DataForms({
  segments,
  categories,
  onCreateUser,
  onCreateItem,
}: {
  segments: string[];
  categories: CategoryInfo[];
  onCreateUser: (name: string, segment: string) => Promise<void>;
  onCreateItem: (data: { title: string; category: string; price: number; tags: string[] }) => Promise<void>;
}) {
  const [userName, setUserName] = useState('');
  const [segment, setSegment] = useState(segments[0] ?? '');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState(categories[0]?.id ?? '');
  const [price, setPrice] = useState('9990');
  const [tags, setTags] = useState('');
  const [busy, setBusy] = useState<'user' | 'item' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submitUser(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy('user');
    try {
      await onCreateUser(userName.trim(), segment);
      setUserName('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function submitItem(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy('item');
    try {
      await onCreateItem({
        title: title.trim(),
        category,
        price: Number(price),
        tags: tags
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean),
      });
      setTitle('');
      setTags('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="data-forms">
      <form className="mini-form" onSubmit={submitUser}>
        <span className="mini-form-title">Новый профиль</span>
        <input
          placeholder="Имя и фамилия"
          value={userName}
          minLength={2}
          maxLength={60}
          required
          onChange={(event) => setUserName(event.target.value)}
        />
        <select value={segment} onChange={(event) => setSegment(event.target.value)}>
          {segments.map((name) => (
            <option value={name} key={name}>
              {name}
            </option>
          ))}
        </select>
        <button type="submit" className="ghost" disabled={busy !== null}>
          {busy === 'user' ? 'Создаём…' : 'Создать профиль'}
        </button>
      </form>

      <form className="mini-form" onSubmit={submitItem}>
        <span className="mini-form-title">Новый товар</span>
        <input
          placeholder="Название товара"
          value={title}
          minLength={2}
          maxLength={80}
          required
          onChange={(event) => setTitle(event.target.value)}
        />
        <div className="mini-form-row">
          <select value={category} onChange={(event) => setCategory(event.target.value)}>
            {categories.map((cat) => (
              <option value={cat.id} key={cat.id}>
                {cat.name}
              </option>
            ))}
          </select>
          <input
            type="number"
            min={1}
            max={10_000_000}
            value={price}
            required
            onChange={(event) => setPrice(event.target.value)}
          />
        </div>
        <input
          placeholder="Теги через запятую"
          value={tags}
          onChange={(event) => setTags(event.target.value)}
        />
        <button type="submit" className="ghost" disabled={busy !== null}>
          {busy === 'item' ? 'Добавляем…' : 'Добавить товар'}
        </button>
      </form>

      {error && <div className="form-error">{error}</div>}
    </div>
  );
}
