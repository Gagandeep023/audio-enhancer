import { describe, expect, it } from 'vitest';
import { SAMPLE_RATE } from './constants';
import {
  SPEECH_SAMPLE_RATE,
  downmixToMono,
  downsampleToSpeechRate,
} from './resample';
import { rms, sine } from './testing';

/** Energy of a tone at `freq` inside a 16 kHz signal, via naive correlation. */
function energyAt(buf: Float32Array, freq: number, sampleRate: number): number {
  let re = 0;
  let im = 0;
  for (let i = 0; i < buf.length; i++) {
    const phase = (2 * Math.PI * freq * i) / sampleRate;
    re += buf[i] * Math.cos(phase);
    im += buf[i] * Math.sin(phase);
  }
  return Math.hypot(re, im) / buf.length;
}

describe('downmixToMono', () => {
  it('averages channels rather than summing them', () => {
    const left = new Float32Array([1, 1]);
    const right = new Float32Array([0, 0]);
    expect(Array.from(downmixToMono([left, right]))).toEqual([0.5, 0.5]);
  });

  it('copies a mono input instead of aliasing it', () => {
    const source = new Float32Array([0.5, 0.25]);
    const out = downmixToMono([source]);
    out[0] = 0;
    expect(source[0]).toBe(0.5);
  });

  it('handles empty input', () => {
    expect(downmixToMono([]).length).toBe(0);
  });
});

describe('downsampleToSpeechRate', () => {
  it('produces exactly one third as many samples', () => {
    const out = downsampleToSpeechRate([sine(1, 440, 0.5)]);
    expect(out.length).toBe(SPEECH_SAMPLE_RATE);
  });

  it('rejects input that is not 48 kHz', () => {
    expect(() => downsampleToSpeechRate([sine(1, 440)], 44100)).toThrow(/48000/);
  });

  it('preserves a speech-band tone', () => {
    const out = downsampleToSpeechRate([sine(1, 1000, 0.5)]);
    // Skip the filter's settling time.
    const settled = out.subarray(2000);
    expect(rms(settled)).toBeCloseTo(0.3536, 1);
    expect(energyAt(settled, 1000, SPEECH_SAMPLE_RATE)).toBeGreaterThan(0.2);
  });

  it('rejects content above the new Nyquist instead of folding it back', () => {
    // 12 kHz would alias to 16000 - 12000 = 4 kHz, right in the speech band,
    // if the anti-alias filter were missing.
    const out = downsampleToSpeechRate([sine(1, 12_000, 0.5)]);
    const settled = out.subarray(2000);
    expect(rms(settled)).toBeLessThan(0.01);
    expect(energyAt(settled, 4000, SPEECH_SAMPLE_RATE)).toBeLessThan(0.01);
  });

  it('keeps a speech tone while killing an ultrasonic one in the same signal', () => {
    const mixed = sine(1, 1500, 0.4);
    const noise = sine(1, 20_000, 0.4);
    for (let i = 0; i < mixed.length; i++) mixed[i] += noise[i];

    const out = downsampleToSpeechRate([mixed]).subarray(2000);
    expect(energyAt(out, 1500, SPEECH_SAMPLE_RATE)).toBeGreaterThan(0.15);
    // 20 kHz folds to 4 kHz without filtering; it must not be there.
    expect(energyAt(out, 4000, SPEECH_SAMPLE_RATE)).toBeLessThan(0.01);
  });

  it('downmixes stereo on the way', () => {
    const out = downsampleToSpeechRate([sine(1, 440, 0.5), sine(1, 440, 0.5)]);
    expect(out.length).toBe(SPEECH_SAMPLE_RATE);
  });

  it('handles empty input', () => {
    expect(downsampleToSpeechRate([new Float32Array(0)]).length).toBe(0);
  });

  it('keeps 48 kHz an exact multiple of the speech rate', () => {
    expect(SAMPLE_RATE % SPEECH_SAMPLE_RATE).toBe(0);
  });
});
