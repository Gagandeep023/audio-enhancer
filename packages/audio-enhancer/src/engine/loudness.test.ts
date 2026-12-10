import { describe, expect, it } from 'vitest';
import { integratedLoudness, kWeight } from './loudness';
import { SAMPLE_RATE } from './constants';
import { rms, sine } from './testing';

/** Amplitude whose peak sits at a given dBFS. */
const atDbfs = (dbfs: number) => 10 ** (dbfs / 20);

describe('integratedLoudness', () => {
  it('matches the EBU Tech 3341 case 1 reference', () => {
    // Stereo 1 kHz sine at -23 dBFS must read -23.0 LUFS within 0.1.
    const amp = atDbfs(-23);
    const lufs = integratedLoudness([sine(5, 1000, amp), sine(5, 1000, amp)]);
    expect(lufs).not.toBeNull();
    expect(lufs!).toBeCloseTo(-23, 1);
  });

  it('reads a full-scale stereo 1 kHz sine as 0 LUFS', () => {
    const lufs = integratedLoudness([sine(5, 1000, 1), sine(5, 1000, 1)]);
    expect(lufs!).toBeCloseTo(0, 1);
  });

  it('reads mono 3 dB below the same signal in stereo', () => {
    // One channel carries half the summed energy of two identical ones.
    const mono = integratedLoudness([sine(5, 1000, 1)])!;
    const stereo = integratedLoudness([sine(5, 1000, 1), sine(5, 1000, 1)])!;
    expect(stereo - mono).toBeCloseTo(3.01, 1);
  });

  it('tracks gain changes one-for-one', () => {
    const base = integratedLoudness([sine(5, 1000, atDbfs(-20))])!;
    const quieter = integratedLoudness([sine(5, 1000, atDbfs(-32))])!;
    expect(base - quieter).toBeCloseTo(12, 1);
  });

  it('calibrates K-weighting to cancel the -0.691 offset at 1 kHz', () => {
    const plain = sine(5, 1000, 1);
    const weighted = kWeight(plain);
    // Skip the first second so the filter state has settled.
    const gainDb = 20 * Math.log10(rms(weighted, SAMPLE_RATE) / rms(plain, SAMPLE_RATE));
    expect(gainDb).toBeCloseTo(0.691, 1);
  });

  it('weights high frequencies above low ones', () => {
    const low = integratedLoudness([sine(5, 100, 0.5)])!;
    const high = integratedLoudness([sine(5, 6000, 0.5)])!;
    expect(high).toBeGreaterThan(low);
  });

  it('returns null for silence rather than a misleading number', () => {
    expect(integratedLoudness([new Float32Array(SAMPLE_RATE * 2)])).toBeNull();
  });

  it('returns null when the clip is shorter than one 400 ms block', () => {
    expect(integratedLoudness([sine(0.3, 1000, 1)])).toBeNull();
  });

  it('rejects sample rates its fixed coefficients do not describe', () => {
    expect(() => integratedLoudness([sine(1, 1000, 1)], 44100)).toThrow(/48000/);
  });
});
