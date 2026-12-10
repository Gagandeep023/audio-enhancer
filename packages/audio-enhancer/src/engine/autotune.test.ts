import { describe, expect, it } from 'vitest';
import { DEFAULT_AUTOTUNE, autotune } from './autotune';
import { SAMPLE_RATE } from './constants';
import { detectPitch, hzToMidi, midiToHz } from './pitch';
import { noise, rms } from './testing';

/** A sung note that is deliberately out of tune by `cents`. */
function offNote(seconds: number, midi: number, cents: number, partials = 6) {
  const hz = midiToHz(midi + cents / 100);
  const n = Math.round(seconds * SAMPLE_RATE);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let h = 1; h <= partials; h++) {
      v += Math.sin((2 * Math.PI * hz * h * i) / SAMPLE_RATE) / h;
    }
    out[i] = v * 0.3;
  }
  return out;
}

function medianMidi(buf: Float32Array) {
  const hz = detectPitch(buf)
    .frames.filter((f) => f.at > SAMPLE_RATE * 0.3 && f.hz !== null)
    .map((f) => f.hz!)
    .sort((a, b) => a - b);
  return hz.length ? hzToMidi(hz[hz.length >> 1]) : null;
}

const run = (buf: Float32Array, o: Partial<typeof DEFAULT_AUTOTUNE> = {}) =>
  autotune([buf], { ...DEFAULT_AUTOTUNE, ...o });

describe('autotune', () => {
  it('pulls a flat note up to pitch', () => {
    // A3 (57) sung 40 cents flat.
    const result = run(offNote(2, 57, -40), { strength: 1, vibratoKeep: 0, retuneMs: 10 });
    const after = medianMidi(result.channels[0])!;
    expect(Math.abs(after - 57) * 100).toBeLessThan(25);
  });

  it('pulls a sharp note down', () => {
    const result = run(offNote(2, 60, 45), { strength: 1, vibratoKeep: 0, retuneMs: 10 });
    expect(Math.abs(medianMidi(result.channels[0])! - 60) * 100).toBeLessThan(25);
  });

  it('does nothing at zero strength', () => {
    const input = offNote(2, 57, -40);
    const result = run(input, { strength: 0 });
    const before = medianMidi(input)!;
    const after = medianMidi(result.channels[0])!;
    expect(Math.abs(after - before) * 100).toBeLessThan(15);
  });

  it('corrects partway at partial strength', () => {
    const input = offNote(2, 57, -50);
    const full = medianMidi(run(input, { strength: 1, vibratoKeep: 0, retuneMs: 10 }).channels[0])!;
    const half = medianMidi(run(input, { strength: 0.5, vibratoKeep: 0, retuneMs: 10 }).channels[0])!;
    const none = medianMidi(input)!;
    // Half strength lands between the two.
    expect(half).toBeGreaterThan(none);
    expect(half).toBeLessThan(full);
  });

  it('leaves a note inside the tolerance alone', () => {
    const input = offNote(2, 57, 8); // 8 cents sharp, inside a 15 cent dead zone
    const result = run(input, { strength: 1, toleranceCents: 15, vibratoKeep: 0 });
    const moved = Math.abs(medianMidi(result.channels[0])! - medianMidi(input)!) * 100;
    expect(moved).toBeLessThan(12);
  });

  it('snaps to the chosen scale, not just the nearest semitone', () => {
    // C#4 (61) is not in C major; it should land on C4 or D4.
    const result = run(offNote(2, 61, 0), {
      key: 'C', scale: 'major', strength: 1, vibratoKeep: 0, retuneMs: 10, maxShiftSemitones: 4,
    });
    const after = medianMidi(result.channels[0])!;
    expect(Math.min(Math.abs(after - 60), Math.abs(after - 62))).toBeLessThan(0.35);
  });

  it('reports how much it moved things', () => {
    const result = run(offNote(2, 57, -40), { strength: 1, vibratoKeep: 0, retuneMs: 10 });
    expect(result.voicedFraction).toBeGreaterThan(0.8);
    expect(result.meanCorrectionCents).toBeGreaterThan(15);
    expect(result.correctionCents.some((c) => c !== null)).toBe(true);
  });

  it('respects the shift ceiling', () => {
    const result = run(offNote(2, 57, -40), {
      strength: 1, maxShiftSemitones: 0.1, vibratoKeep: 0, retuneMs: 10,
    });
    const moved = Math.abs(medianMidi(result.channels[0])! - medianMidi(offNote(2, 57, -40))!);
    expect(moved).toBeLessThan(0.3);
  });

  it('keeps vibrato when asked to', () => {
    // 5 Hz vibrato, 50 cents deep, around a note that is already in tune.
    const n = SAMPLE_RATE * 2;
    const buf = new Float32Array(n);
    let phase = 0;
    for (let i = 0; i < n; i++) {
      const t = i / SAMPLE_RATE;
      const hz = midiToHz(57 + 0.5 * Math.sin(2 * Math.PI * 5 * t));
      phase += (2 * Math.PI * hz) / SAMPLE_RATE;
      let v = 0;
      for (let h = 1; h <= 6; h++) v += Math.sin(phase * h) / h;
      buf[i] = v * 0.3;
    }
    const spread = (out: Float32Array) => {
      const hz = detectPitch(out).frames.filter((f) => f.hz).map((f) => hzToMidi(f.hz!));
      return Math.max(...hz) - Math.min(...hz);
    };
    const kept = spread(run(buf, { strength: 1, vibratoKeep: 1, retuneMs: 10 }).channels[0]);
    const flattened = spread(run(buf, { strength: 1, vibratoKeep: 0, retuneMs: 10 }).channels[0]);
    expect(kept).toBeGreaterThan(flattened);
  });

  it('leaves unvoiced audio alone', () => {
    const input = noise(1, 0.2, 3);
    const result = run(input, { strength: 1 });
    expect(result.voicedFraction).toBeLessThan(0.4);
    expect(20 * Math.log10(rms(result.channels[0]) / rms(input))).toBeCloseTo(0, 0);
  });

  it('corrects every channel identically so stereo does not phase', () => {
    const left = offNote(1.5, 57, -40);
    const right = Float32Array.from(left, (v) => v * 0.6);
    const result = autotune([left, right], { ...DEFAULT_AUTOTUNE, strength: 1 });
    for (let i = 4000; i < left.length - 4000; i += 1013) {
      if (Math.abs(result.channels[0][i]) < 1e-5) continue;
      expect(result.channels[1][i] / result.channels[0][i]).toBeCloseTo(0.6, 3);
    }
  });

  it('handles empty input', () => {
    const result = autotune([]);
    expect(result.channels).toHaveLength(0);
    expect(result.voicedFraction).toBe(0);
  });

  it('preserves duration', () => {
    const input = offNote(1, 57, -30);
    expect(run(input).channels[0].length).toBe(input.length);
  });
});
