import { describe, expect, it } from 'vitest';
import { FRAME_SIZE, RNNOISE_DELAY, SAMPLE_RATE } from './constants';
import { runRnnoise } from './denoise';
import { noiseFloorRms } from './measure';
import { addInto, chirp, correlation, noise, rms, sine, voiceLike } from './testing';

describe('runRnnoise', () => {
  it('rejects anything that is not 48 kHz', () => {
    expect(() => runRnnoise([sine(1, 440)], 44100)).toThrow(/48000/);
  });

  it('rejects ragged channels', () => {
    expect(() => runRnnoise([sine(1, 440), sine(0.5, 440)], SAMPLE_RATE)).toThrow(
      /equal length/,
    );
  });

  it('returns channels the same length as the input', () => {
    const dry = [voiceLike(1.5)];
    const pass = runRnnoise(dry, SAMPLE_RATE);
    expect(pass.wet).toHaveLength(1);
    expect(pass.wet[0].length).toBe(dry[0].length);
  });

  it('handles a length that is not a whole number of frames', () => {
    const dry = [voiceLike(1)];
    const ragged = [dry[0].subarray(0, dry[0].length - 137)];
    const pass = runRnnoise(ragged, SAMPLE_RATE);
    expect(pass.wet[0].length).toBe(ragged[0].length);
    // The tail must still be processed rather than left as zeros.
    expect(rms(pass.wet[0], pass.wet[0].length - 2000)).toBeGreaterThan(0.001);
  });

  it('returns the denoised signal aligned with the input', () => {
    // This is the regression guard on RNNOISE_DELAY. The library emits audio
    // 960 samples behind its input; if that compensation is ever dropped,
    // the strength control would comb-filter instead of blend.
    // A chirp, not a tone or a harmonic stack: only an aperiodic signal has
    // an unambiguous correlation peak to measure against.
    const dry = chirp(3, 150, 6000);
    const pass = runRnnoise([dry], SAMPLE_RATE);

    const start = SAMPLE_RATE;
    const length = SAMPLE_RATE;
    let best = { lag: Number.NaN, score: -Infinity };
    for (let lag = -1500; lag <= 1500; lag++) {
      const score = correlation(dry, pass.wet[0], lag, start, length);
      if (score > best.score) best = { lag, score };
    }

    expect(best.lag).toBe(0);
    expect(best.score).toBeGreaterThan(0.9);
  });

  it('keeps the delay an exact multiple of the frame size', () => {
    expect(RNNOISE_DELAY % FRAME_SIZE).toBe(0);
  });

  it('lowers the noise floor of a noisy recording', () => {
    const clean = voiceLike(3);
    const dry = addInto(Float32Array.from(clean), noise(3, 0.05, 7));
    const pass = runRnnoise([dry], SAMPLE_RATE);

    const before = noiseFloorRms([dry], pass.vad, pass.frameSize);
    const after = noiseFloorRms(pass.wet, pass.vad, pass.frameSize);
    if (before !== null && after !== null) {
      expect(after).toBeLessThan(before);
    }
    // Whatever the VAD decided, the overall energy of a noisy signal must drop.
    expect(rms(pass.wet[0])).toBeLessThan(rms(dry));
  });

  it('all but silences pure noise', () => {
    const dry = noise(2, 0.2, 11);
    const pass = runRnnoise([dry], SAMPLE_RATE);
    // Skip the first second: the suppressor needs time to learn the floor.
    const residual = rms(pass.wet[0], SAMPLE_RATE);
    expect(20 * Math.log10(residual / rms(dry, SAMPLE_RATE))).toBeLessThan(-20);
  });

  it('reports speech probability per frame, aligned to the input', () => {
    const half = Math.round(1.5 * SAMPLE_RATE);
    const dry = new Float32Array(half * 2);
    dry.set(voiceLike(1.5), 0); // speech in the first half, silence in the second

    const pass = runRnnoise([dry], SAMPLE_RATE);
    expect(pass.vad.length).toBe(Math.ceil(dry.length / FRAME_SIZE));

    const frameOf = (seconds: number) =>
      Math.floor((seconds * SAMPLE_RATE) / FRAME_SIZE);
    const speechFrames = pass.vad.subarray(frameOf(0.3), frameOf(1.3));
    const silentFrames = pass.vad.subarray(frameOf(1.9), frameOf(2.9));
    const mean = (a: Float32Array) => a.reduce((s, v) => s + v, 0) / a.length;

    expect(mean(speechFrames)).toBeGreaterThan(mean(silentFrames));
    expect(mean(silentFrames)).toBeLessThan(0.1);
  });

  it('gives each channel its own state instead of sharing one', () => {
    // Left carries voice, right carries noise. A shared state would let the
    // right channel's noise estimate bleed into the left.
    const left = voiceLike(2);
    const right = noise(2, 0.2, 3);
    const pass = runRnnoise([left, right], SAMPLE_RATE);

    const leftKept = rms(pass.wet[0], SAMPLE_RATE) / rms(left, SAMPLE_RATE);
    const rightKept = rms(pass.wet[1], SAMPLE_RATE) / rms(right, SAMPLE_RATE);
    expect(leftKept).toBeGreaterThan(rightKept * 5);
  });

  it('reports progress ending at 1', () => {
    const seen: number[] = [];
    runRnnoise([voiceLike(2)], SAMPLE_RATE, (f) => seen.push(f));
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.at(-1)).toBe(1);
    expect(Math.min(...seen)).toBeGreaterThan(0);
    expect(Math.max(...seen)).toBeLessThanOrEqual(1);
  });
});

describe('noiseFloorRms', () => {
  it('measures only the frames the VAD marked speech-free', () => {
    const frames = 10;
    const signal = new Float32Array(frames * FRAME_SIZE);
    const vad = new Float32Array(frames);
    for (let f = 0; f < frames; f++) {
      const loud = f < 5;
      vad[f] = loud ? 0.9 : 0.01;
      signal.fill(loud ? 0.5 : 0.01, f * FRAME_SIZE, (f + 1) * FRAME_SIZE);
    }
    // Only the quiet half counts, so the result is 0.01 and not the average.
    expect(noiseFloorRms([signal], vad, FRAME_SIZE)).toBeCloseTo(0.01, 6);
  });

  it('returns null when every frame contains speech', () => {
    const vad = new Float32Array(4).fill(0.99);
    expect(noiseFloorRms([new Float32Array(4 * FRAME_SIZE)], vad, FRAME_SIZE)).toBeNull();
  });
});
