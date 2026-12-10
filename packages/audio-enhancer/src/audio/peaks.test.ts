import { describe, expect, it } from 'vitest';
import { computePeaks, vadToBuckets } from './peaks';

describe('computePeaks', () => {
  it('captures the extremes within each bucket', () => {
    const channel = new Float32Array([0.5, -0.9, 0.2, 0.1, 0.8, -0.3]);
    const peaks = computePeaks([channel], 2);
    expect(peaks.buckets).toBe(2);
    expect(peaks.max[0]).toBeCloseTo(0.5, 6);
    expect(peaks.min[0]).toBeCloseTo(-0.9, 6);
    expect(peaks.max[1]).toBeCloseTo(0.8, 6);
    expect(peaks.min[1]).toBeCloseTo(-0.3, 6);
  });

  it('keeps min and max separate so asymmetry stays visible', () => {
    // A signal offset entirely above zero must not look symmetric.
    const channel = new Float32Array([0.6, 0.8, 0.7, 0.9]);
    const peaks = computePeaks([channel], 1);
    expect(peaks.min[0]).toBeGreaterThan(0);
    expect(peaks.max[0]).toBeCloseTo(0.9, 6);
  });

  it('reports RMS, not just the envelope', () => {
    const channel = new Float32Array(100).fill(0.5);
    expect(computePeaks([channel], 1).rms[0]).toBeCloseTo(0.5, 5);
  });

  it('spans every channel', () => {
    const left = new Float32Array([0.1, 0.1]);
    const right = new Float32Array([0.1, -0.9]);
    expect(computePeaks([left, right], 1).min[0]).toBeCloseTo(-0.9, 6);
  });

  it('handles more buckets than samples without producing holes', () => {
    const peaks = computePeaks([new Float32Array([1, -1])], 8);
    expect(peaks.buckets).toBe(8);
    for (let i = 0; i < 8; i++) {
      expect(Number.isFinite(peaks.max[i])).toBe(true);
      expect(Number.isFinite(peaks.min[i])).toBe(true);
    }
  });

  it('returns zeroed output for empty input instead of throwing', () => {
    expect(Array.from(computePeaks([], 4).max)).toEqual([0, 0, 0, 0]);
    expect(Array.from(computePeaks([new Float32Array(0)], 2).rms)).toEqual([0, 0]);
  });

  it('never returns fewer than one bucket', () => {
    expect(computePeaks([new Float32Array([1])], 0).buckets).toBe(1);
    expect(computePeaks([new Float32Array([1])], -5).buckets).toBe(1);
  });
});

describe('vadToBuckets', () => {
  it('maps frames onto display columns, keeping the strongest in each', () => {
    const frameSize = 480;
    const vad = new Float32Array([0, 0.9, 0, 0]);
    const columns = vadToBuckets(vad, frameSize, frameSize * 4, 2);
    expect(columns).toHaveLength(2);
    expect(columns[0]).toBeCloseTo(0.9, 6);
    expect(columns[1]).toBeCloseTo(0, 6);
  });

  it('returns zeros when there is nothing to map', () => {
    expect(Array.from(vadToBuckets(new Float32Array(0), 480, 0, 3))).toEqual([0, 0, 0]);
  });
});
