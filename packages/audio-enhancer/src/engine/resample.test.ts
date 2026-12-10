import { describe, expect, it } from 'vitest';
import { SAMPLE_RATE } from './constants';
import {
  SPEECH_SAMPLE_RATE,
  downmixToMono,
  downsampleToSpeechRate,
  fromConverterRate,
  resample,
  toConverterRate,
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

describe('resample (arbitrary rates)', () => {
  const SR_IN = 48_000;
  const SR_OUT = 22_050;

  /** Energy at a frequency, by correlation. */
  function energyAt(buf: Float32Array, hz: number, rate: number, skip = 0): number {
    let re = 0;
    let im = 0;
    let n = 0;
    for (let i = skip; i < buf.length - skip; i++) {
      const phase = (2 * Math.PI * hz * i) / rate;
      re += buf[i] * Math.cos(phase);
      im += buf[i] * Math.sin(phase);
      n++;
    }
    return n ? Math.hypot(re, im) / n : 0;
  }

  function tone(seconds: number, hz: number, rate: number, amp = 0.5) {
    const n = Math.round(seconds * rate);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * hz * i) / rate);
    return out;
  }

  it('produces the expected number of samples', () => {
    const input = tone(1, 440, SR_IN);
    expect(resample(input, SR_IN, SR_OUT).length).toBe(SR_OUT);
    expect(resample(tone(1, 440, SR_OUT), SR_OUT, SR_IN).length).toBe(SR_IN);
  });

  it('returns a copy, not the same array, when rates match', () => {
    const input = tone(0.1, 440, SR_IN);
    const out = resample(input, SR_IN, SR_IN);
    out[0] = 999;
    expect(input[0]).not.toBe(999);
  });

  it('preserves a speech-band tone through a down-and-back round trip', () => {
    const hz = 1000;
    const input = tone(0.5, hz, SR_IN);
    const round = fromConverterRate(toConverterRate(input));
    const skip = 2000;
    const before = energyAt(input, hz, SR_IN, skip);
    const after = energyAt(round, hz, SR_IN, skip);
    expect(20 * Math.log10(after / before)).toBeGreaterThan(-1);
  });

  it('rejects content above the new Nyquist instead of aliasing it down', () => {
    // 15 kHz cannot exist at 22050; without the stretched kernel it would
    // fold to 22050 - 15000 = 7050 Hz, straight into the voice.
    const down = toConverterRate(tone(0.5, 15_000, SR_IN));
    expect(energyAt(down, 7050, SR_OUT, 1500)).toBeLessThan(0.004);
    expect(rms(down, 1500, down.length - 1500)).toBeLessThan(0.02);
  });

  it('keeps a tone that is safely below the new Nyquist', () => {
    const down = toConverterRate(tone(0.5, 4000, SR_IN));
    expect(energyAt(down, 4000, SR_OUT, 1500)).toBeGreaterThan(0.15);
  });

  it('does not shift the pitch', () => {
    const down = toConverterRate(tone(0.5, 300, SR_IN));
    // The tone must still read as 300 Hz at the new rate, not 300*ratio.
    expect(energyAt(down, 300, SR_OUT, 1500)).toBeGreaterThan(0.15);
    expect(energyAt(down, 653, SR_OUT, 1500)).toBeLessThan(0.02);
  });

  it('preserves DC level', () => {
    const flat = new Float32Array(SR_IN).fill(0.4);
    const down = toConverterRate(flat);
    expect(rms(down, 2000, down.length - 2000)).toBeCloseTo(0.4, 2);
  });

  it('upsamples as well as downsamples', () => {
    const up = fromConverterRate(tone(0.3, 500, SR_OUT));
    expect(up.length).toBe(Math.floor(0.3 * SR_OUT * (SR_IN / SR_OUT)));
    expect(energyAt(up, 500, SR_IN, 3000)).toBeGreaterThan(0.15);
  });

  it('handles empty input and rejects nonsense rates', () => {
    expect(resample(new Float32Array(0), SR_IN, SR_OUT).length).toBe(0);
    expect(() => resample(new Float32Array(10), 0, SR_OUT)).toThrow(/positive/);
    expect(() => resample(new Float32Array(10), SR_IN, -1)).toThrow(/positive/);
  });
});
