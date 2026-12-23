/**
 * Automatic classification of app items (#1056).
 *
 * A small, dependency-free multinomial naive Bayes classifier over tokenised
 * text. It supports training from labelled examples, prediction with ranked
 * probabilities, and accuracy metrics (accuracy, per-class precision/recall/F1
 * and a confusion matrix) so classification quality can be measured.
 */

export type AppCategory = string;

export interface TrainingExample {
  text: string;
  label: AppCategory;
}

export interface Prediction {
  label: AppCategory;
  /** Normalised probability of the winning label, in [0, 1]. */
  confidence: number;
  /** Probability for every known label, sorted descending. */
  scores: Array<{ label: AppCategory; probability: number }>;
}

export interface ClassMetrics {
  label: AppCategory;
  precision: number;
  recall: number;
  f1: number;
  support: number;
}

export interface AccuracyReport {
  /** Fraction of predictions that matched the expected label. */
  accuracy: number;
  /** Number of evaluated examples. */
  total: number;
  /** Per-label precision/recall/F1. */
  perClass: ClassMetrics[];
  /** confusion[expected][predicted] = count. */
  confusion: Record<AppCategory, Record<AppCategory, number>>;
}

const TOKEN_RE = /[a-z0-9]+/g;

/** Lowercase and split text into word tokens. */
export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(TOKEN_RE) ?? []).filter((t) => t.length > 1);
}

export class NaiveBayesClassifier {
  private readonly tokenCounts = new Map<AppCategory, Map<string, number>>();
  private readonly classDocCounts = new Map<AppCategory, number>();
  private readonly vocabulary = new Set<string>();
  private totalDocs = 0;

  /** Train the classifier on a batch of labelled examples. */
  train(examples: readonly TrainingExample[]): this {
    for (const { text, label } of examples) {
      const tokens = tokenize(text);
      let counts = this.tokenCounts.get(label);
      if (!counts) {
        counts = new Map();
        this.tokenCounts.set(label, counts);
      }
      for (const token of tokens) {
        counts.set(token, (counts.get(token) ?? 0) + 1);
        this.vocabulary.add(token);
      }
      this.classDocCounts.set(label, (this.classDocCounts.get(label) ?? 0) + 1);
      this.totalDocs += 1;
    }
    return this;
  }

  /** Labels seen during training. */
  get labels(): AppCategory[] {
    return [...this.classDocCounts.keys()];
  }

  /** Predict the most likely label for `text`, with ranked probabilities. */
  predict(text: string): Prediction {
    const labels = this.labels;
    if (labels.length === 0) {
      throw new Error('Classifier has not been trained');
    }
    const tokens = tokenize(text);
    const vocabSize = this.vocabulary.size || 1;
    const logScores = new Map<AppCategory, number>();

    for (const label of labels) {
      const docCount = this.classDocCounts.get(label) ?? 0;
      let score = Math.log(docCount / this.totalDocs);
      const counts = this.tokenCounts.get(label) ?? new Map<string, number>();
      const totalTokens = [...counts.values()].reduce((a, b) => a + b, 0);
      for (const token of tokens) {
        const count = counts.get(token) ?? 0;
        // Laplace smoothing keeps unseen tokens from zeroing out a class.
        score += Math.log((count + 1) / (totalTokens + vocabSize));
      }
      logScores.set(label, score);
    }

    const maxLog = Math.max(...logScores.values());
    const expScores = new Map<AppCategory, number>();
    let sum = 0;
    for (const [label, score] of logScores) {
      const value = Math.exp(score - maxLog);
      expScores.set(label, value);
      sum += value;
    }

    const scores = [...expScores.entries()]
      .map(([label, value]) => ({ label, probability: value / sum }))
      .sort((a, b) => b.probability - a.probability);

    return {
      label: scores[0].label,
      confidence: scores[0].probability,
      scores,
    };
  }

  /** Convenience wrapper returning only the predicted label. */
  classify(text: string): AppCategory {
    return this.predict(text).label;
  }
}

/** Train a fresh classifier from labelled examples. */
export function trainClassifier(examples: readonly TrainingExample[]): NaiveBayesClassifier {
  return new NaiveBayesClassifier().train(examples);
}

/** Evaluate a trained classifier against labelled examples. */
export function evaluateClassifier(
  classifier: NaiveBayesClassifier,
  examples: readonly TrainingExample[],
): AccuracyReport {
  const labels = classifier.labels;
  const confusion: Record<AppCategory, Record<AppCategory, number>> = {};
  for (const expected of labels) {
    confusion[expected] = {};
    for (const predicted of labels) confusion[expected][predicted] = 0;
  }

  let correct = 0;
  for (const { text, label } of examples) {
    const predicted = classifier.classify(text);
    if (!confusion[label]) confusion[label] = {};
    confusion[label][predicted] = (confusion[label][predicted] ?? 0) + 1;
    if (predicted === label) correct += 1;
  }

  const perClass: ClassMetrics[] = labels.map((label) => {
    const truePositives = confusion[label]?.[label] ?? 0;
    let predictedPositive = 0;
    let actualPositive = 0;
    for (const other of labels) {
      predictedPositive += confusion[other]?.[label] ?? 0;
      actualPositive += confusion[label]?.[other] ?? 0;
    }
    const precision = predictedPositive === 0 ? 0 : truePositives / predictedPositive;
    const recall = actualPositive === 0 ? 0 : truePositives / actualPositive;
    const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
    return { label, precision, recall, f1, support: actualPositive };
  });

  return {
    accuracy: examples.length === 0 ? 0 : correct / examples.length,
    total: examples.length,
    perClass,
    confusion,
  };
}
