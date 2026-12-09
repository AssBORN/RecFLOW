/**
 * Потоковая матричная факторизация (BPR-MF).
 *
 * Модель обучается инкрементально: на каждое взаимодействие выполняется
 * один шаг стохастического градиента по pairwise-функции потерь BPR
 * (Bayesian Personalized Ranking) с отрицательной выборкой.
 * Никаких переобучений «с нуля» — параметры живут в памяти и периодически
 * сохраняются снапшотом в PostgreSQL.
 */
import { gaussian, makeRng } from '../rng.ts';

export interface MFSnapshot {
  dim: number;
  updates: number;
  loss: number;
  users: Array<[string, number[], number]>;
  items: Array<[string, number[], number]>;
}

function sigmoid(x: number): number {
  if (x >= 0) return 1 / (1 + Math.exp(-x));
  const e = Math.exp(x);
  return e / (1 + e);
}

export class BPRMF {
  readonly dim: number;
  private lr: number;
  private reg: number;
  private rng: () => number;

  private userFactors = new Map<string, Float64Array>();
  private itemFactors = new Map<string, Float64Array>();
  private userBias = new Map<string, number>();
  private itemBias = new Map<string, number>();

  private itemPool: string[] = [];
  private poolIndex = new Map<string, number>();

  updates = 0;
  lossEma = 0.693;
  version = 0;

  constructor(dim: number, lr: number, reg: number, seed = 42) {
    this.dim = dim;
    this.lr = lr;
    this.reg = reg;
    this.rng = makeRng(seed);
  }

  setItems(ids: string[]): void {
    this.itemPool = ids;
    this.poolIndex = new Map(ids.map((id, idx) => [id, idx]));
  }

  private initFactor(scale: number): Float64Array {
    const vec = new Float64Array(this.dim);
    for (let i = 0; i < this.dim; i += 1) vec[i] = gaussian(this.rng) * scale;
    return vec;
  }

  private userVector(userId: string): Float64Array {
    let vec = this.userFactors.get(userId);
    if (!vec) {
      vec = this.initFactor(0.08);
      this.userFactors.set(userId, vec);
      this.userBias.set(userId, 0);
    }
    return vec;
  }

  private itemVector(itemId: string): Float64Array {
    let vec = this.itemFactors.get(itemId);
    if (!vec) {
      vec = this.initFactor(0.08);
      this.itemFactors.set(itemId, vec);
      this.itemBias.set(itemId, 0);
    }
    return vec;
  }

  /** Скалярная оценка пары пользователь–товар. */
  score(userId: string, itemId: string): number {
    const u = this.userFactors.get(userId);
    const i = this.itemFactors.get(itemId);
    const ub = this.userBias.get(userId) ?? 0;
    const ib = this.itemBias.get(itemId) ?? 0;
    if (!u || !i) return ub + ib;
    let dot = 0;
    for (let d = 0; d < this.dim; d += 1) dot += u[d] * i[d];
    return dot + ub + ib;
  }

  private sampleNegative(exclude: string): string | null {
    if (this.itemPool.length < 2) return null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = this.itemPool[Math.floor(this.rng() * this.itemPool.length)];
      if (candidate !== exclude) return candidate;
    }
    return null;
  }

  /** Один шаг BPR-SGD по положительному взаимодействию. */
  train(userId: string, positiveId: string, negatives = 2): number {
    const pu = this.userVector(userId);
    const qi = this.itemVector(positiveId);
    let loss = 0;

    for (let n = 0; n < negatives; n += 1) {
      const negativeId = this.sampleNegative(positiveId);
      if (!negativeId) continue;
      const qj = this.itemVector(negativeId);

      const x = this.score(userId, positiveId) - this.score(userId, negativeId);
      const g = sigmoid(-x); // -∂L/∂x для BPR
      loss += -Math.log(Math.max(sigmoid(x), 1e-9));

      const puCopy = Float64Array.from(pu);
      const qiCopy = Float64Array.from(qi);
      const qjCopy = Float64Array.from(qj);
      const lr = this.lr;

      for (let d = 0; d < this.dim; d += 1) {
        pu[d] += lr * (g * (qiCopy[d] - qjCopy[d]) - this.reg * puCopy[d]);
        qi[d] += lr * (g * puCopy[d] - this.reg * qiCopy[d]);
        qj[d] += lr * (-g * puCopy[d] - this.reg * qjCopy[d]);
      }

      const bi = (this.itemBias.get(positiveId) ?? 0) + lr * (g - this.reg * (this.itemBias.get(positiveId) ?? 0));
      const bj = (this.itemBias.get(negativeId) ?? 0) + lr * (-g - this.reg * (this.itemBias.get(negativeId) ?? 0));
      this.itemBias.set(positiveId, bi);
      this.itemBias.set(negativeId, bj);
    }

    this.updates += 1;
    this.lossEma = 0.995 * this.lossEma + 0.005 * (loss / Math.max(1, negatives));
    return loss;
  }

  norm(userId: string): number {
    const vec = this.userFactors.get(userId);
    if (!vec) return 0;
    let sum = 0;
    for (let d = 0; d < this.dim; d += 1) sum += vec[d] * vec[d];
    return Math.sqrt(sum);
  }

  serialize(): MFSnapshot {
    return {
      dim: this.dim,
      updates: this.updates,
      loss: this.lossEma,
      users: [...this.userFactors.entries()].map(([id, vec]) => [id, Array.from(vec), this.userBias.get(id) ?? 0]),
      items: [...this.itemFactors.entries()].map(([id, vec]) => [id, Array.from(vec), this.itemBias.get(id) ?? 0]),
    };
  }

  static fromSnapshot(snapshot: MFSnapshot, lr: number, reg: number): BPRMF {
    const model = new BPRMF(snapshot.dim, lr, reg);
    for (const [id, vec, bias] of snapshot.users) {
      model.userFactors.set(id, Float64Array.from(vec));
      model.userBias.set(id, bias);
    }
    for (const [id, vec, bias] of snapshot.items) {
      model.itemFactors.set(id, Float64Array.from(vec));
      model.itemBias.set(id, bias);
    }
    model.updates = snapshot.updates;
    model.lossEma = snapshot.loss;
    return model;
  }
}

export { sigmoid };
