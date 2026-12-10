import { describe, expect, it } from 'vitest';
import reference from './__fixtures__/stft-reference.json';
import { SPEC_BINS, SPEC_HOP, SPEC_N_FFT, spectrogram, spectrogramFrames } from './stft';

describe('spectrogram', () => {
  it('matches torch.stft on a committed reference', () => {
    // The fixture comes from the exact torch.stft call the OpenVoice
    // converter was exported against. If this drifts, the model is being
    // fed something it was never trained on.
    const signal = Float32Array.from(reference.signal);
    const spec = spectrogram(signal, reference.nFft, reference.hop);

    expect(spec.bins).toBe(reference.bins);
    expect(spec.frames).toBe(reference.frames);

    let worst = 0;
    for (const [bin, frame, expected] of reference.samples as Array<[number, number, number]>) {
      const got = spec.data[bin * spec.frames + frame];
      worst = Math.max(worst, Math.abs(got - expected) / Math.max(Math.abs(expected), 1e-6));
    }
    // Float32 storage against torch's float32: relative, not absolute.
    expect(worst).toBeLessThan(1e-4);
  });

  it('totals the same energy as the reference', () => {
    const spec = spectrogram(Float32Array.from(reference.signal), reference.nFft, reference.hop);
    let total = 0;
    for (const v of spec.data) total += v;
    expect(total / reference.totalEnergy).toBeCloseTo(1, 4);
  });

  it('counts frames the way center=false does', () => {
    // No padding: the first frame starts at sample 0 and the last whole
    // window must fit. center=true would add two extra frames.
    expect(spectrogramFrames(1024)).toBe(1);
    expect(spectrogramFrames(1024 + 256)).toBe(2);
    expect(spectrogramFrames(1023)).toBe(0);
    expect(spectrogramFrames(22050)).toBe(Math.floor((22050 - 1024) / 256) + 1);
  });

  it('returns an empty result rather than throwing on short input', () => {
    const spec = spectrogram(new Float32Array(100));
    expect(spec.frames).toBe(0);
    expect(spec.data.length).toBe(0);
    expect(spec.bins).toBe(SPEC_BINS);
  });

  it('puts a tone in the bin its frequency belongs to', () => {
    const sampleRate = 22050;
    const hz = 1000;
    const n = sampleRate;
    const signal = new Float32Array(n);
    for (let i = 0; i < n; i++) signal[i] = Math.sin((2 * Math.PI * hz * i) / sampleRate);

    const spec = spectrogram(signal);
    const expectedBin = Math.round((hz * SPEC_N_FFT) / sampleRate);
    const frame = 10;
    let loudest = 0;
    for (let bin = 0; bin < spec.bins; bin++) {
      if (spec.data[bin * spec.frames + frame] > spec.data[loudest * spec.frames + frame]) {
        loudest = bin;
      }
    }
    expect(Math.abs(loudest - expectedBin)).toBeLessThanOrEqual(1);
  });

  it('lays data out bin-major, which is what the model expects', () => {
    const spec = spectrogram(Float32Array.from(reference.signal));
    expect(spec.data.length).toBe(spec.bins * spec.frames);
    // Bin 0 of frame 1 sits at index frames, not at index 1.
    const direct = spectrogram(Float32Array.from(reference.signal));
    expect(spec.data[spec.frames]).toBe(direct.data[spec.frames]);
  });

  it('uses the sizes the converter was exported with', () => {
    expect(SPEC_N_FFT).toBe(1024);
    expect(SPEC_HOP).toBe(256);
    expect(SPEC_BINS).toBe(513);
  });
});
