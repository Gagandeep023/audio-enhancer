import { describe, expect, it } from 'vitest';
import { SAMPLE_RATE } from './constants';
import { DEFAULT_LIMITER, VOICE_COMPRESSOR, compress, limit } from './dynamics';
import { peakOf, toDb } from './gain';
import { noise, rms, sine, voiceLike } from './testing';

describe('compress', () => {
  it('leaves a signal below the threshold alone', () => {
    const quiet = sine(1, 440, 0.01); // -40 dBFS, well under -26
    const before = Float32Array.from(quiet);
    const reduction = compress([quiet], SAMPLE_RATE);
    expect(reduction).toBeLessThan(0.5);
    for (let i = 0; i < quiet.length; i += 211) {
      expect(quiet[i]).toBeCloseTo(before[i], 3);
    }
  });

  it('pulls down a signal above the threshold', () => {
    const loud = sine(2, 440, 0.9);
    const before = rms(loud, SAMPLE_RATE);
    const reduction = compress([loud], SAMPLE_RATE);
    expect(reduction).toBeGreaterThan(3);
    expect(rms(loud, SAMPLE_RATE)).toBeLessThan(before);
  });

  it('narrows the dynamic range between a quiet and a loud passage', () => {
    const half = SAMPLE_RATE * 2;
    const signal = new Float32Array(half * 2);
    signal.set(voiceLike(2, 0.05), 0); // quiet half
    signal.set(voiceLike(2, 0.8), half); // loud half

    const rangeBefore = toDb(rms(signal, half)) - toDb(rms(signal, 0, half));
    compress([signal], SAMPLE_RATE);
    const rangeAfter = toDb(rms(signal, half)) - toDb(rms(signal, 0, half));

    expect(rangeAfter).toBeLessThan(rangeBefore);
    expect(rangeBefore - rangeAfter).toBeGreaterThan(3);
  });

  it('applies identical gain to both channels so the image does not move', () => {
    // Right is a fixed fraction of left; compression must preserve that.
    const left = voiceLike(1, 0.8);
    const right = Float32Array.from(left, (v) => v * 0.5);
    compress([left, right], SAMPLE_RATE);
    for (let i = 500; i < left.length; i += 997) {
      if (Math.abs(left[i]) < 1e-5) continue;
      expect(right[i] / left[i]).toBeCloseTo(0.5, 5);
    }
  });

  it('does nothing at a ratio of 1', () => {
    const buf = sine(1, 440, 0.9);
    const before = Float32Array.from(buf);
    expect(compress([buf], SAMPLE_RATE, { ...VOICE_COMPRESSOR, ratio: 1 })).toBe(0);
    expect(Array.from(buf)).toEqual(Array.from(before));
  });

  it('reduces more at a higher ratio', () => {
    const gentle = sine(2, 440, 0.9);
    const hard = Float32Array.from(gentle);
    const a = compress([gentle], SAMPLE_RATE, { ...VOICE_COMPRESSOR, ratio: 2 });
    const b = compress([hard], SAMPLE_RATE, { ...VOICE_COMPRESSOR, ratio: 10 });
    expect(b).toBeGreaterThan(a);
  });
});

describe('limit', () => {
  it('never lets the signal exceed the ceiling', () => {
    const hot = sine(1, 440, 1.8); // deliberately over full scale
    const reduction = limit([hot], SAMPLE_RATE);
    expect(peakOf([hot])).toBeLessThanOrEqual(DEFAULT_LIMITER.ceiling + 1e-6);
    expect(reduction).toBeGreaterThan(0);
  });

  it('leaves a signal already under the ceiling untouched', () => {
    const safe = sine(1, 440, 0.5);
    const before = Float32Array.from(safe);
    expect(limit([safe], SAMPLE_RATE)).toBe(0);
    expect(Array.from(safe)).toEqual(Array.from(before));
  });

  it('starts backing off before a transient instead of clipping it', () => {
    const buf = new Float32Array(SAMPLE_RATE);
    buf.fill(0.4);
    const spikeAt = SAMPLE_RATE / 2;
    buf[spikeAt] = 3;

    limit([buf], SAMPLE_RATE);
    expect(buf[spikeAt]).toBeLessThanOrEqual(DEFAULT_LIMITER.ceiling + 1e-6);
    // The gain is already on its way down a millisecond ahead of the peak.
    const aheadMs = Math.round(SAMPLE_RATE / 1000);
    expect(buf[spikeAt - aheadMs]).toBeLessThan(0.4);
  });

  it('recovers gain after the peak rather than ducking the whole file', () => {
    const buf = new Float32Array(SAMPLE_RATE * 2);
    buf.fill(0.4);
    buf[1000] = 5;
    limit([buf], SAMPLE_RATE);
    // A second later the gain is back, so the tail is untouched.
    expect(buf[SAMPLE_RATE + 1000]).toBeCloseTo(0.4, 4);
  });

  it('keeps channels linked', () => {
    const left = sine(1, 440, 1.5);
    const right = Float32Array.from(left, (v) => v * 0.25);
    limit([left, right], SAMPLE_RATE);
    for (let i = 100; i < left.length; i += 997) {
      if (Math.abs(left[i]) < 1e-5) continue;
      expect(right[i] / left[i]).toBeCloseTo(0.25, 5);
    }
  });

  it('handles noise-driven peaks without clipping', () => {
    const hot = noise(1, 1.4, 5);
    limit([hot], SAMPLE_RATE);
    expect(peakOf([hot])).toBeLessThanOrEqual(DEFAULT_LIMITER.ceiling + 1e-6);
  });

  it('returns 0 for an empty signal', () => {
    expect(limit([new Float32Array(0)], SAMPLE_RATE)).toBe(0);
    expect(limit([], SAMPLE_RATE)).toBe(0);
  });
});
