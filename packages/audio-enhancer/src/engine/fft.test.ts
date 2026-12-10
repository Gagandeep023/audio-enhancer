import { describe, expect, it } from 'vitest';
import { FFT, hannWindow } from './fft';

/** Naive O(n^2) DFT, as ground truth for the fast one. */
function dft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  const outRe = new Float64Array(n);
  const outIm = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    for (let t = 0; t < n; t++) {
      const angle = (-2 * Math.PI * k * t) / n;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      outRe[k] += re[t] * c - im[t] * s;
      outIm[k] += re[t] * s + im[t] * c;
    }
  }
  return { outRe, outIm };
}

describe('FFT', () => {
  it('rejects sizes that are not powers of two', () => {
    for (const bad of [0, 1, 3, 100, 1000]) {
      expect(() => new FFT(bad)).toThrow(/power of two/);
    }
    expect(() => new FFT(1024)).not.toThrow();
  });

  it('matches a naive DFT', () => {
    for (const n of [8, 16, 64, 256]) {
      const re = new Float64Array(n);
      const im = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        re[i] = Math.sin(i * 0.37) + 0.3 * Math.cos(i * 1.1);
        im[i] = 0.1 * Math.sin(i * 0.9);
      }
      const expected = dft(Float64Array.from(re), Float64Array.from(im));
      new FFT(n).transform(re, im);
      for (let k = 0; k < n; k++) {
        expect(re[k]).toBeCloseTo(expected.outRe[k], 8);
        expect(im[k]).toBeCloseTo(expected.outIm[k], 8);
      }
    }
  });

  it('puts a pure tone in exactly one bin', () => {
    const n = 1024;
    const bin = 64;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = Math.cos((2 * Math.PI * bin * i) / n);
    new FFT(n).transform(re, im);

    const mag = (k: number) => Math.hypot(re[k], im[k]);
    // A real cosine splits its energy between k and n-k, each n/2.
    expect(mag(bin)).toBeCloseTo(n / 2, 6);
    expect(mag(n - bin)).toBeCloseTo(n / 2, 6);
    for (const k of [1, 10, 63, 65, 200]) expect(mag(k)).toBeLessThan(1e-8);
  });

  it('puts a DC signal entirely in bin zero', () => {
    const n = 64;
    const re = new Float64Array(n).fill(2);
    const im = new Float64Array(n);
    new FFT(n).transform(re, im);
    expect(re[0]).toBeCloseTo(128, 9);
    for (let k = 1; k < n; k++) expect(Math.hypot(re[k], im[k])).toBeLessThan(1e-9);
  });

  it('rejects mismatched buffer lengths', () => {
    expect(() => new FFT(16).transform(new Float64Array(8), new Float64Array(16)))
      .toThrow(/16 long/);
  });

  it('reuses its tables across calls', () => {
    // Same instance, two transforms: the second must not be corrupted by the
    // first, which it would be if the tables were mutated in place.
    const fft = new FFT(32);
    const run = () => {
      const re = new Float64Array(32);
      const im = new Float64Array(32);
      for (let i = 0; i < 32; i++) re[i] = Math.sin(i);
      fft.transform(re, im);
      return Array.from(re);
    };
    expect(run()).toEqual(run());
  });
});

describe('hannWindow', () => {
  it('is periodic, matching torch.hann_window', () => {
    const w = hannWindow(8);
    // Periodic (not symmetric): starts at 0, never returns to 0 at the end.
    expect(w[0]).toBeCloseTo(0, 12);
    expect(w[4]).toBeCloseTo(1, 12);
    expect(w[7]).toBeGreaterThan(0);
    expect(w[7]).toBeCloseTo(w[1], 12);
  });

  it('sums to half its length', () => {
    const w = hannWindow(1024);
    const sum = w.reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(512, 6);
  });
});
