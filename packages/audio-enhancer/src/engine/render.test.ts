import { describe, expect, it } from 'vitest';
import { SAMPLE_RATE } from './constants';
import { runRnnoise } from './denoise';
import { peakOf } from './gain';
import { integratedLoudness } from './loudness';
import { render } from './render';
import { addInto, rms, sine, voiceLike, voiceWithGaps } from './testing';
import { DEFAULT_OPTIONS, PRESETS, type RenderOptions } from './types';

/** Speech with real gaps in it, so the noise floor is measurable. */
function fixture(seconds = 3, voiceAmp = 0.3, noiseAmp = 0.04) {
  const dry = [voiceWithGaps(seconds, voiceAmp, noiseAmp)];
  return { dry, pass: runRnnoise(dry, SAMPLE_RATE) };
}

function quiet(amplitude: number, seconds = 4) {
  const dry = [voiceLike(seconds, amplitude)];
  return { dry, pass: runRnnoise(dry, SAMPLE_RATE) };
}

const bypass: RenderOptions = PRESETS.original;

describe('render blending', () => {
  it('returns the original sample for sample at strength 0 with no processing', () => {
    const { dry, pass } = fixture(1);
    const result = render(dry, pass, bypass);
    expect(Array.from(result.channels[0])).toEqual(Array.from(dry[0]));
  });

  it('returns the fully denoised signal at strength 1', () => {
    const { dry, pass } = fixture(1);
    const result = render(dry, pass, { ...bypass, strength: 1 });
    for (let i = 0; i < pass.wet[0].length; i += 101) {
      expect(result.channels[0][i]).toBeCloseTo(pass.wet[0][i], 6);
    }
  });

  it('blends linearly in between', () => {
    const { dry, pass } = fixture(1);
    const result = render(dry, pass, { ...bypass, strength: 0.5 });
    for (let i = 0; i < dry[0].length; i += 101) {
      expect(result.channels[0][i]).toBeCloseTo((dry[0][i] + pass.wet[0][i]) / 2, 6);
    }
  });

  it('removes more noise as strength rises', () => {
    const { dry, pass } = fixture();
    let previous = Infinity;
    for (const strength of [0, 0.25, 0.5, 0.75, 1]) {
      const residual = rms(
        render(dry, pass, { ...bypass, strength }).channels[0],
        SAMPLE_RATE,
      );
      expect(residual).toBeLessThanOrEqual(previous + 1e-6);
      previous = residual;
    }
  });

  it('clamps strength outside 0..1 instead of extrapolating', () => {
    const { dry, pass } = fixture(1);
    const over = render(dry, pass, { ...bypass, strength: 4 });
    const under = render(dry, pass, { ...bypass, strength: -2 });
    for (let i = 0; i < dry[0].length; i += 211) {
      expect(over.channels[0][i]).toBeCloseTo(pass.wet[0][i], 6);
      expect(under.channels[0][i]).toBeCloseTo(dry[0][i], 6);
    }
  });
});

describe('render reporting', () => {
  it('reports the noise reduction it achieved', () => {
    const { dry, pass } = fixture();
    const result = render(dry, pass, { ...bypass, strength: 1 });
    expect(result.noiseReductionDb).not.toBeNull();
    expect(result.noiseReductionDb!).toBeGreaterThan(15);
  });

  it('reports no reduction when nothing was asked for', () => {
    const { dry, pass } = fixture();
    expect(render(dry, pass, bypass).noiseReductionDb!).toBeCloseTo(0, 6);
  });

  it('does not let a clarity boost inflate the reported reduction', () => {
    // The presence bell raises the noise floor it sits on. The reported
    // figure describes the denoiser, so it must not move.
    const { dry, pass } = fixture();
    const flat = render(dry, pass, { ...bypass, strength: 1 });
    const boosted = render(dry, pass, { ...bypass, strength: 1, clarityDb: 9 });
    expect(boosted.noiseReductionDb!).toBeCloseTo(flat.noiseReductionDb!, 6);
  });

  it('does not let makeup gain inflate the reported reduction', () => {
    const { dry, pass } = fixture();
    const flat = render(dry, pass, { ...bypass, strength: 1 });
    const loud = render(dry, pass, {
      ...bypass,
      strength: 1,
      levelMode: 'loudness',
      targetLufs: -14,
      maxGainDb: 30,
      limiter: true,
    });
    expect(loud.noiseReductionDb!).toBeCloseTo(flat.noiseReductionDb!, 6);
  });

  it('reports lufsBefore as the untouched input, not the result', () => {
    const { dry, pass } = quiet(0.02);
    const result = render(dry, pass, DEFAULT_OPTIONS);
    expect(result.lufsBefore!).toBeCloseTo(integratedLoudness(dry)!, 3);
    expect(result.lufsAfter!).toBeGreaterThan(result.lufsBefore!);
  });

  it('reuses a precomputed dry loudness instead of remeasuring', () => {
    const { dry, pass } = fixture(1);
    expect(render(dry, pass, bypass, { dryLufs: -12.5 }).lufsBefore).toBe(-12.5);
  });

  it('reports compressor and limiter activity', () => {
    const { dry, pass } = quiet(0.9, 3);
    const result = render(dry, pass, { ...DEFAULT_OPTIONS, targetLufs: -6 });
    expect(result.compressorReductionDb).toBeGreaterThan(0);
    expect(result.limiterReductionDb).toBeGreaterThan(0);
  });
});

describe('render enhancement', () => {
  it('brings a quiet recording up to the loudness target', () => {
    // A -40 LUFS source: the case the enhancer exists for.
    const { dry, pass } = quiet(0.02);
    expect(integratedLoudness(dry)!).toBeLessThan(-35);

    const result = render(dry, pass, DEFAULT_OPTIONS);
    expect(result.lufsAfter!).toBeCloseTo(DEFAULT_OPTIONS.targetLufs, 0);
    expect(result.gainAppliedDb).toBeGreaterThan(15);
  });

  it('pulls a too-loud recording down to the target', () => {
    const { dry, pass } = quiet(0.9);
    const result = render(dry, pass, { ...DEFAULT_OPTIONS, targetLufs: -23 });
    expect(result.gainAppliedDb).toBeLessThan(0);
    expect(result.lufsAfter!).toBeCloseTo(-23, 0);
  });

  it('hits each preset loudness target', () => {
    const { dry, pass } = quiet(0.02);
    for (const name of ['voice', 'loud', 'broadcast'] as const) {
      const options = PRESETS[name];
      expect(render(dry, pass, options).lufsAfter!).toBeCloseTo(options.targetLufs, 0);
    }
  });

  it('refuses to amplify near-silence into hiss', () => {
    // -66 LUFS: audible as hiss if lifted 50 dB, so the cap must hold.
    const { dry, pass } = quiet(0.001);
    const result = render(dry, pass, { ...DEFAULT_OPTIONS, maxGainDb: 12 });
    expect(result.gainAppliedDb).toBe(12);
    // Still quiet, which is the honest outcome for a dead recording.
    expect(result.lufsAfter!).toBeLessThan(DEFAULT_OPTIONS.targetLufs - 20);
  });

  it('leaves the gain alone when the input is too quiet to measure', () => {
    const { dry, pass } = quiet(0.0002);
    const result = render(dry, pass, DEFAULT_OPTIONS);
    expect(result.lufsBefore).toBeNull();
    expect(result.gainAppliedDb).toBe(0);
  });

  it('never exceeds full scale, whatever the target', () => {
    const { dry, pass } = quiet(0.02);
    for (const targetLufs of [-23, -16, -14, -9]) {
      const result = render(dry, pass, { ...DEFAULT_OPTIONS, targetLufs });
      expect(peakOf(result.channels)).toBeLessThanOrEqual(1);
    }
  });

  it('lifts the presence band when clarity is raised', () => {
    const dry = [addInto(sine(2, 3000, 0.2), sine(2, 200, 0.2))];
    const pass = runRnnoise(dry, SAMPLE_RATE);
    const result = render(dry, pass, { ...bypass, clarityDb: 8 });
    expect(rms(result.channels[0], SAMPLE_RATE)).toBeGreaterThan(
      rms(dry[0], SAMPLE_RATE),
    );
  });

  it('thins out low-mid body when warmth is cut', () => {
    const dry = [sine(2, 220, 0.3)];
    const pass = runRnnoise(dry, SAMPLE_RATE);
    const result = render(dry, pass, { ...bypass, warmthDb: -9 });
    expect(rms(result.channels[0], SAMPLE_RATE)).toBeLessThan(
      rms(dry[0], SAMPLE_RATE) * 0.6,
    );
  });

  it('removes rumble without touching the voice band', () => {
    const dry = [addInto(sine(2, 30, 0.4), sine(2, 1000, 0.4))];
    const pass = runRnnoise(dry, SAMPLE_RATE);
    const result = render(dry, pass, { ...bypass, highPassHz: 85 });
    // The 30 Hz component is gone, so roughly half the energy goes with it.
    expect(rms(result.channels[0], SAMPLE_RATE)).toBeLessThan(
      rms(dry[0], SAMPLE_RATE) * 0.85,
    );
  });

  it('applies the peak target in peak mode', () => {
    const { dry, pass } = fixture();
    const result = render(dry, pass, {
      ...bypass,
      levelMode: 'peak',
      targetPeak: 0.8,
      maxGainDb: 24,
    });
    expect(peakOf(result.channels)).toBeCloseTo(0.8, 2);
  });

  it('leaves the level alone in off mode', () => {
    const { dry, pass } = fixture();
    expect(render(dry, pass, { ...bypass, strength: 1 }).gainAppliedDb).toBe(0);
  });

  it('handles stereo', () => {
    const dry = [voiceWithGaps(2, 0.2, 0.03, 2), voiceWithGaps(2, 0.15, 0.03, 3)];
    const pass = runRnnoise(dry, SAMPLE_RATE);
    const result = render(dry, pass, DEFAULT_OPTIONS);
    expect(result.channels).toHaveLength(2);
    expect(result.channels[0].length).toBe(dry[0].length);
    expect(peakOf(result.channels)).toBeLessThanOrEqual(1);
  });

  it('does not mutate the input', () => {
    const { dry, pass } = fixture(1);
    const before = Float32Array.from(dry[0]);
    render(dry, pass, DEFAULT_OPTIONS);
    expect(Array.from(dry[0])).toEqual(Array.from(before));
  });
});
