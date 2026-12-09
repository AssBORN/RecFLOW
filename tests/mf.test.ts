/** Тесты потоковой матричной факторизации. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { BPRMF } from '../src/server/ml/mf.ts';

test('BPR-MF повышает отрыв позитивного товара от отрицательных', () => {
  const mf = new BPRMF(8, 0.08, 0.01, 11);
  mf.setItems(['a', 'b', 'c', 'd', 'e', 'f']);

  const gapBefore = mf.score('u1', 'a') - mf.score('u1', 'c');
  for (let step = 0; step < 80; step += 1) mf.train('u1', 'a', 2);
  const gapAfter = mf.score('u1', 'a') - mf.score('u1', 'c');

  assert.ok(gapAfter > gapBefore, `отрыв должен расти: ${gapBefore} → ${gapAfter}`);
  assert.equal(mf.updates, 80);
});

test('Снапшот модели полностью восстанавливает параметры', () => {
  const mf = new BPRMF(6, 0.05, 0.01, 3);
  mf.setItems(['a', 'b', 'c']);
  mf.train('u1', 'a', 2);
  mf.train('u2', 'b', 2);

  const restored = BPRMF.fromSnapshot(mf.serialize(), 0.05, 0.01);
  assert.equal(restored.dim, 6);
  assert.equal(restored.updates, mf.updates);
  assert.ok(Math.abs(restored.score('u1', 'a') - mf.score('u1', 'a')) < 1e-9);
});

test('Неизвестный пользователь получает нулевую оценку без обучения', () => {
  const mf = new BPRMF(4, 0.05, 0.01);
  mf.setItems(['a', 'b']);
  assert.equal(mf.score('unknown', 'a'), 0);
});
