import { describe, expect, it } from 'vitest';
import {
  applyGain,
  clampInPlace,
  fromDb,
  normalizePeak,
  peakOf,
  rmsOf,
  toDb,
} from './gain';
import { sine } from './testing';

describe('decibel conversion', () => {
  it('round-trips', () => {
    for (const db of [-60, -20, -6, 0, 6, 20]) {
      expect(toDb(fromDb(db))).toBeCloseTo(db, 6);
    }
  });

  it('maps unity to 0 dB and halving to -6 dB', () => {
    expect(toDb(1)).toBeCloseTo(0, 9);
    expect(toDb(0.5)).toBeCloseTo(-6.02, 2);
  });

  it('floors silence instead of returning -Infinity', () => {
    expect(Number.isFinite(toDb(0))).toBe(true);
    expect(toDb(0)).toBeLessThan(-200);
  });
});

describe('peakOf', () => {
  it('finds the largest magnitude across every channel', () => {
    expect(peakOf([new Float32Array([0.1, -0.7]), new Float32Array([0.3, 0.2])]))
      .toBeCloseTo(0.7, 6);
  });

  it('returns 0 for silence', () => {
    expect(peakOf([new Float32Array(10)])).toBe(0);
  });
});

describe('rmsOf', () => {
  it('reports 0.7071 for a full-scale sine', () => {
    expect(rmsOf(sine(1, 1000, 1))).toBeCloseTo(Math.SQRT1_2, 3);
  });

  it('returns 0 for an empty range', () => {
    expect(rmsOf(new Float32Array(10), 5, 5)).toBe(0);
  });
});

describe('normalizePeak', () => {
  it('lifts a quiet signal to the target', () => {
    const channels = [sine(0.1, 440, 0.1)];
    const gain = normalizePeak(channels, 0.95, 32);
    expect(gain).toBeCloseTo(9.5, 1);
    expect(peakOf(channels)).toBeCloseTo(0.95, 3);
  });

  it('refuses to amplify past maxGain, so near-silence stays quiet', () => {
    const channels = [sine(0.1, 440, 0.0001)];
    const gain = normalizePeak(channels, 0.95, 8);
    expect(gain).toBe(8);
    expect(peakOf(channels)).toBeLessThan(0.01);
  });

  it('pulls a hot signal down', () => {
    const channels = [sine(0.1, 440, 2)];
    expect(normalizePeak(channels, 0.95, 8)).toBeCloseTo(0.475, 3);
    expect(peakOf(channels)).toBeCloseTo(0.95, 3);
  });

  it('leaves silence alone rather than dividing by zero', () => {
    const channels = [new Float32Array(100)];
    expect(normalizePeak(channels, 0.95, 8)).toBe(1);
    expect(peakOf(channels)).toBe(0);
  });

  it('scales every channel by the same factor', () => {
    const left = sine(0.05, 440, 0.4);
    const right = Float32Array.from(left, (v) => v * 0.5);
    normalizePeak([left, right], 0.95, 8);
    for (let i = 10; i < left.length; i += 97) {
      if (Math.abs(left[i]) < 1e-6) continue;
      expect(right[i] / left[i]).toBeCloseTo(0.5, 5);
    }
  });
});

describe('applyGain', () => {
  it('is a no-op at unity', () => {
    const buf = new Float32Array([0.1, 0.2]);
    const before = Float32Array.from(buf);
    applyGain([buf], 1);
    expect(Array.from(buf)).toEqual(Array.from(before));
  });

  it('scales by the given factor', () => {
    const buf = new Float32Array([0.1, -0.2]);
    applyGain([buf], 2);
    expect(buf[0]).toBeCloseTo(0.2, 6);
    expect(buf[1]).toBeCloseTo(-0.4, 6);
  });
});

describe('clampInPlace', () => {
  it('bounds samples to the ceiling in both directions', () => {
    const buf = new Float32Array([2, -2, 0.5]);
    clampInPlace([buf]);
    expect(Array.from(buf)).toEqual([1, -1, 0.5]);
  });
});
