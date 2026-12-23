import { describe, expect, it } from 'vitest';
import {
  NaiveBayesClassifier,
  evaluateClassifier,
  tokenize,
  trainClassifier,
  type TrainingExample,
} from './appClassifier';

const TRAINING: TrainingExample[] = [
  { text: 'create a new will with beneficiaries and guardians', label: 'will' },
  { text: 'edit will beneficiaries and check in', label: 'will' },
  { text: 'will dashboard shows owned and inheriting wills', label: 'will' },
  { text: 'claim inheritance as a beneficiary', label: 'inherit' },
  { text: 'beneficiary lookup and claim released inheritance', label: 'inherit' },
  { text: 'guardian onboarding and guardian approval', label: 'guardian' },
  { text: 'guardian panel approve will release', label: 'guardian' },
  { text: 'security settings two factor authentication', label: 'settings' },
  { text: 'address book and notification settings', label: 'settings' },
];

describe('tokenize', () => {
  it('lowercases and drops single-character tokens', () => {
    expect(tokenize('Create a NEW Will!')).toEqual(['create', 'new', 'will']);
  });
});

describe('NaiveBayesClassifier', () => {
  it('throws when predicting before training', () => {
    expect(() => new NaiveBayesClassifier().predict('anything')).toThrow();
  });

  it('classifies unseen text into the expected category', () => {
    const classifier = trainClassifier(TRAINING);
    expect(classifier.classify('claim my inheritance as beneficiary')).toBe('inherit');
    expect(classifier.classify('guardian approval panel')).toBe('guardian');
    expect(classifier.classify('two factor authentication settings')).toBe('settings');
    expect(classifier.classify('create will with beneficiaries')).toBe('will');
  });

  it('returns ranked probabilities that sum to one', () => {
    const classifier = trainClassifier(TRAINING);
    const prediction = classifier.predict('guardian approve release');
    expect(prediction.label).toBe('guardian');
    expect(prediction.confidence).toBeGreaterThan(0);
    expect(prediction.confidence).toBeLessThanOrEqual(1);
    const total = prediction.scores.reduce((sum, s) => sum + s.probability, 0);
    expect(total).toBeCloseTo(1, 5);
    expect(prediction.scores[0].label).toBe(prediction.label);
  });
});

describe('evaluateClassifier', () => {
  it('reports perfect accuracy on the training set', () => {
    const classifier = trainClassifier(TRAINING);
    const report = evaluateClassifier(classifier, TRAINING);
    expect(report.total).toBe(TRAINING.length);
    expect(report.accuracy).toBe(1);
    expect(report.perClass.every((m) => m.f1 === 1)).toBe(true);
    expect(report.confusion.will.will).toBe(3);
  });

  it('reports partial accuracy and confusion counts on mixed examples', () => {
    const classifier = trainClassifier(TRAINING);
    const report = evaluateClassifier(classifier, [
      { text: 'claim inheritance beneficiary', label: 'inherit' },
      { text: 'claim inheritance beneficiary', label: 'will' },
    ]);
    expect(report.total).toBe(2);
    expect(report.accuracy).toBe(0.5);
    expect(report.confusion.will.inherit).toBe(1);
  });
});
