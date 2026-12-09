/** Текущий экземпляр модели и её версия (живут в памяти процесса). */
import { config } from '../config.ts';
import { BPRMF } from './mf.ts';
import { combiner } from './combiner.ts';

export let mf = new BPRMF(config.dim, config.lr, config.reg, 7);
export let modelVersion = 1;

export function setMf(next: BPRMF): void {
  mf = next;
}

export function bumpModelVersion(): number {
  modelVersion += 1;
  return modelVersion;
}

export function currentModelVersion(): number {
  return modelVersion;
}

export function setModelVersion(value: number): void {
  modelVersion = Math.max(1, value);
}

/** Полный сброс параметров (используется администратором). */
export function resetModels(): void {
  mf = new BPRMF(config.dim, config.lr, config.reg, 7);
  combiner.weights = [0.55, 0.28, 0.22, 0.05];
  combiner.bias = -0.35;
  combiner.updates = 0;
  modelVersion = 1;
}

export { combiner };
