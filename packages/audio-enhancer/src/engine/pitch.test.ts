import { describe, expect, it } from 'vitest';
import { SAMPLE_RATE } from './constants';
import {
  detectPitch,
  hzToMidi,
  hzToSemitones,
  midiToHz,
} from './pitch';
import { noise, sine, voiceLike } from './testing';

/** Median detected pitch across the confident frames. */
function medianHz(channel: Float32Array) {
  const hz = detectPitch(channel)
    .frames.map((f) => f.hz)
    .filter((h): h is number => h !== null)
    .sort((a, b) => a - b);
  return hz.length ? hz[hz.length >> 1] : null;
}

/** A harmonic stack, which is what trips naive autocorrelation. */
function harmonic(seconds: number, f0: number, partials = 8) {
  const n = Math.round(seconds * SAMPLE_RATE);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let h = 1; h <= partials; h++) {
      v += Math.sin((2 * Math.PI * f0 * h * i) / SAMPLE_RATE) / h;
    }
    out[i] = v * 0.25;
  }
  return out;
}

describe('detectPitch', () => {
  it('finds a pure tone within a few cents', () => {
    for (const hz of [100, 220, 440]) {
      const found = medianHz(sine(0.5, hz, 0.4))!;
      expect(Math.abs(hzToSemitones(hz, found)) * 100).toBeLessThan(10);
    }
  });

  it('finds the fundamental of a harmonic stack, not an octave above it', () => {
    // The failure that makes pitch correction sound broken: a voice at 120 Hz
    // read as 240 means the shifter drags it an octave.
    const found = medianHz(harmonic(1, 120))!;
    expect(found).toBeGreaterThan(112);
    expect(found).toBeLessThan(128);
  });

  it('is not fooled by a missing fundamental', () => {
    // Partials from the 2nd up: the ear still hears 150 Hz, and so should this.
    const n = SAMPLE_RATE;
    const buf = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let v = 0;
      for (let h = 2; h <= 7; h++) v += Math.sin((2 * Math.PI * 150 * h * i) / SAMPLE_RATE) / h;
      buf[i] = v * 0.3;
    }
    const found = medianHz(buf);
    expect(found).not.toBeNull();
    expect(Math.abs(hzToSemitones(150, found!))).toBeLessThan(0.6);
  });

  it('tracks a glide rather than reporting one average', () => {
    const n = SAMPLE_RATE;
    const buf = new Float32Array(n);
    let phase = 0;
    for (let i = 0; i < n; i++) {
      const hz = 150 + (100 * i) / n; // 150 -> 250 Hz
      phase += (2 * Math.PI * hz) / SAMPLE_RATE;
      buf[i] = 0.4 * Math.sin(phase);
    }
    const frames = detectPitch(buf).frames.filter((f) => f.hz !== null);
    const first = frames[2].hz!;
    const last = frames[frames.length - 3].hz!;
    expect(first).toBeLessThan(175);
    expect(last).toBeGreaterThan(225);
  });

  it('reports no pitch for silence', () => {
    const frames = detectPitch(new Float32Array(SAMPLE_RATE)).frames;
    expect(frames.every((f) => f.hz === null)).toBe(true);
    expect(frames.every((f) => f.confidence === 0)).toBe(true);
  });

  it('is unconfident about noise', () => {
    const frames = detectPitch(noise(0.5, 0.3, 5)).frames;
    const voiced = frames.filter((f) => f.hz !== null).length;
    expect(voiced / frames.length).toBeLessThan(0.3);
  });

  it('rejects pitches outside the configured range', () => {
    // A 50 Hz tone is below the voice range and must not be reported.
    expect(medianHz(sine(0.5, 50, 0.4))).toBeNull();
  });

  it('is confident on a steady voiced signal', () => {
    const frames = detectPitch(voiceLike(1, 0.3)).frames;
    const mean = frames.reduce((s, f) => s + f.confidence, 0) / frames.length;
    expect(mean).toBeGreaterThan(0.7);
  });

  it('reports frame positions at the window centre, evenly spaced', () => {
    const track = detectPitch(sine(0.3, 200, 0.3));
    expect(track.hop).toBe(256);
    for (let i = 1; i < track.frames.length; i++) {
      expect(track.frames[i].at - track.frames[i - 1].at).toBe(track.hop);
    }
  });

  it('handles audio shorter than one window', () => {
    expect(detectPitch(new Float32Array(100)).frames).toHaveLength(0);
  });
});

describe('note conversion', () => {
  it('puts A4 at MIDI 69', () => {
    expect(hzToMidi(440)).toBeCloseTo(69, 6);
    expect(midiToHz(69)).toBeCloseTo(440, 6);
  });

  it('round-trips', () => {
    for (const midi of [40, 55, 60, 69, 81]) {
      expect(hzToMidi(midiToHz(midi))).toBeCloseTo(midi, 6);
    }
  });

  it('makes an octave 12 semitones', () => {
    expect(hzToSemitones(220, 440)).toBeCloseTo(12, 6);
    expect(hzToSemitones(440, 220)).toBeCloseTo(-12, 6);
  });
});
