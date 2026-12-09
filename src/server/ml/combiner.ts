/**
 * Обучаемый линейный комбайнер (логистическая регрессия).
 *
 * Смешивает четыре сигнала: матричную факторизацию, контент, популярность
 * и новизну. Веса обновляются онлайн по pairwise-схеме: показ, по которому
 * был клик, противопоставляется показу без клика.
 */
import { sigmoid } from './mf.ts';

export interface CombinerSnapshot {
  weights: number[];
  bias: number;
  updates: number;
}

const FEATURE_COUNT = 4;
const PRIOR = [0.55, 0.28, 0.22, 0.05];

export class Combiner {
  weights: number[] = [...PRIOR];
  bias = -0.35;
  updates = 0;
  private lr = 0.015;

  predict(features: number[]): number {
    let z = this.bias;
    for (let i = 0; i < FEATURE_COUNT; i += 1) z += this.weights[i] * (features[i] ?? 0);
    return sigmoid(z);
  }

  /** Парное обновление: positive должен ранжироваться выше negative. */
  trainPair(positive: number[], negative: number[]): void {
    let z = 0;
    for (let i = 0; i < FEATURE_COUNT; i += 1) {
      z += this.weights[i] * ((positive[i] ?? 0) - (negative[i] ?? 0));
    }
    const g = sigmoid(-z); // -∂L/∂z
    for (let i = 0; i < FEATURE_COUNT; i += 1) {
      const delta = g * ((positive[i] ?? 0) - (negative[i] ?? 0));
      this.weights[i] = Math.min(1.4, Math.max(0.02, this.weights[i] + this.lr * delta));
    }
    this.updates += 1;
  }

  serialize(): CombinerSnapshot {
    return { weights: [...this.weights], bias: this.bias, updates: this.updates };
  }

  restore(snapshot: CombinerSnapshot): void {
    if (Array.isArray(snapshot.weights) && snapshot.weights.length === FEATURE_COUNT) {
      this.weights = snapshot.weights.map((w) => Number(w));
    }
    this.bias = Number(snapshot.bias ?? this.bias);
    this.updates = Number(snapshot.updates ?? 0);
  }

  asObject(): { mf: number; content: number; popularity: number; novelty: number; bias: number } {
    const [mf, content, popularity, novelty] = this.weights;
    return {
      mf: Number(mf.toFixed(3)),
      content: Number(content.toFixed(3)),
      popularity: Number(popularity.toFixed(3)),
      novelty: Number(novelty.toFixed(3)),
      bias: Number(this.bias.toFixed(3)),
    };
  }
}

export const combiner = new Combiner();
