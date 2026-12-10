import { describe, expect, it } from 'vitest';
import { Biquad } from './biquad';
import { FRAME_SIZE, SAMPLE_RATE } from './constants';
import { DEFAULT_ROOM, suppressRoom } from './room';
import { rms, sine } from './testing';

const toDb = (x: number) => 20 * Math.log10(x);

/** Speech for the first half, silence-with-a-tail for the second. */
function withGap(seconds = 2) {
  const n = Math.round(seconds * SAMPLE_RATE);
  const signal = sine(seconds, 300, 0.4);
  const frames = Math.ceil(n / FRAME_SIZE);
  const vad = new Float32Array(frames);
  for (let f = 0; f < frames; f++) vad[f] = f < frames / 2 ? 0.95 : 0.02;
  return { signal, vad, half: Math.floor(n / 2) };
}

describe('suppressRoom', () => {
  it('does nothing at zero depth', () => {
    const { signal, vad } = withGap(0.5);
    const before = Float32Array.from(signal);
    expect(suppressRoom([signal], vad, FRAME_SIZE, SAMPLE_RATE)).toBe(0);
    expect(Array.from(signal)).toEqual(Array.from(before));
  });

  it('pulls the gaps down and leaves speech alone', () => {
    const { signal, vad, half } = withGap();
    const speechBefore = rms(signal, 0, half);
    const gapBefore = rms(signal, half + SAMPLE_RATE / 2);

    suppressRoom([signal], vad, FRAME_SIZE, SAMPLE_RATE, {
      ...DEFAULT_ROOM,
      depthDb: 12,
    });

    // Measured well after the release has settled.
    const gapAfter = rms(signal, half + SAMPLE_RATE / 2);
    expect(toDb(gapAfter / gapBefore)).toBeLessThan(-10);
    // Speech, sampled away from the boundary, is untouched.
    expect(toDb(rms(signal, SAMPLE_RATE / 4, half - 2000) / speechBefore))
      .toBeGreaterThan(-0.5);
  });

  it('never attenuates more than the depth asked for', () => {
    const { signal, vad } = withGap();
    const reached = suppressRoom([signal], vad, FRAME_SIZE, SAMPLE_RATE, {
      ...DEFAULT_ROOM,
      depthDb: 8,
    });
    expect(reached).toBeLessThanOrEqual(8.01);
    expect(reached).toBeGreaterThan(7);
  });

  it('opens fast enough not to swallow the start of a word', () => {
    // Silence, then speech: the first word must survive.
    const n = SAMPLE_RATE;
    const signal = sine(1, 300, 0.4);
    const frames = Math.ceil(n / FRAME_SIZE);
    const vad = new Float32Array(frames);
    for (let f = 0; f < frames; f++) vad[f] = f > frames / 2 ? 0.95 : 0.02;

    suppressRoom([signal], vad, FRAME_SIZE, SAMPLE_RATE, {
      ...DEFAULT_ROOM,
      depthDb: 18,
    });
    // 20 ms after speech starts the gain is essentially back.
    const onset = Math.floor(n / 2);
    const after = rms(signal, onset + 960, onset + 4000);
    expect(toDb(after / 0.2828)).toBeGreaterThan(-1.5);
  });

  it('keeps channels linked', () => {
    const { signal, vad } = withGap(1);
    const right = Float32Array.from(signal, (v) => v * 0.5);
    suppressRoom([signal, right], vad, FRAME_SIZE, SAMPLE_RATE, {
      ...DEFAULT_ROOM,
      depthDb: 10,
    });
    for (let i = 500; i < signal.length; i += 997) {
      if (Math.abs(signal[i]) < 1e-6) continue;
      expect(right[i] / signal[i]).toBeCloseTo(0.5, 5);
    }
  });

  it('handles empty input', () => {
    expect(suppressRoom([], new Float32Array(1), FRAME_SIZE, SAMPLE_RATE)).toBe(0);
  });
});

describe('Biquad.butterworthHighPass', () => {
  it('is 3 dB down at the corner regardless of order', () => {
    for (const order of [2, 4, 6]) {
      const stages = Biquad.butterworthHighPass(SAMPLE_RATE, 100, order);
      const total = stages.reduce((db, s) => db + toDb(s.magnitudeAt(SAMPLE_RATE, 100)), 0);
      expect(total).toBeCloseTo(-3.01, 1);
    }
  });

  it('rolls off twice as steeply at 4th order as at 2nd', () => {
    const at = (order: number, freq: number) =>
      Biquad.butterworthHighPass(SAMPLE_RATE, 100, order)
        .reduce((db, s) => db + toDb(s.magnitudeAt(SAMPLE_RATE, freq)), 0);
    // One octave below the corner: 12 dB/oct vs 24 dB/oct.
    expect(at(2, 50)).toBeCloseTo(-12, 0);
    expect(at(4, 50)).toBeCloseTo(-24, 0);
  });

  it('leaves the voice band alone', () => {
    const total = Biquad.butterworthHighPass(SAMPLE_RATE, 85, 4)
      .reduce((db, s) => db + toDb(s.magnitudeAt(SAMPLE_RATE, 300)), 0);
    expect(total).toBeGreaterThan(-0.6);
  });

  it('rejects an odd order', () => {
    expect(() => Biquad.butterworthHighPass(SAMPLE_RATE, 100, 3)).toThrow(/even order/);
  });
});
