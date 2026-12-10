import { SAMPLE_RATE } from './constants';

/** Deterministic PRNG so noise-based tests don't flake. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function sine(
  seconds: number,
  freq: number,
  amplitude = 1,
  sampleRate = SAMPLE_RATE,
): Float32Array {
  const n = Math.round(seconds * sampleRate);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = amplitude * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  }
  return out;
}

/** White noise at a given amplitude, from a fixed seed. */
export function noise(
  seconds: number,
  amplitude = 0.1,
  seed = 1,
  sampleRate = SAMPLE_RATE,
): Float32Array {
  const rand = mulberry32(seed);
  const n = Math.round(seconds * sampleRate);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = (rand() * 2 - 1) * amplitude;
  return out;
}

/**
 * Harmonic stack with a 120 Hz fundamental and a slow amplitude envelope.
 * Close enough to voiced speech that rnnoise's VAD keeps it rather than
 * gating it away, which plain tones and noise are not.
 */
export function voiceLike(
  seconds: number,
  amplitude = 0.3,
  sampleRate = SAMPLE_RATE,
): Float32Array {
  const n = Math.round(seconds * sampleRate);
  const out = new Float32Array(n);
  const partials = [1, 2, 3, 4, 5, 6, 7, 8];
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    let v = 0;
    for (const h of partials) {
      v += Math.sin(2 * Math.PI * 120 * h * t) / h;
    }
    // Syllable-rate envelope, never fully closing.
    const env = 0.55 + 0.45 * Math.sin(2 * Math.PI * 3.5 * t);
    out[i] = amplitude * env * v;
  }
  return out;
}

export function addInto(target: Float32Array, source: Float32Array): Float32Array {
  const n = Math.min(target.length, source.length);
  for (let i = 0; i < n; i++) target[i] += source[i];
  return target;
}

/** Normalized cross-correlation of `b` against `a` shifted by `lag`. */
export function correlation(
  a: Float32Array,
  b: Float32Array,
  lag: number,
  start: number,
  length: number,
): number {
  let num = 0;
  let energyA = 0;
  let energyB = 0;
  for (let i = 0; i < length; i++) {
    const x = a[start + i];
    const y = b[start + i + lag];
    num += x * y;
    energyA += x * x;
    energyB += y * y;
  }
  return num / Math.sqrt(energyA * energyB || 1);
}

export function rms(buf: Float32Array, start = 0, end = buf.length): number {
  let sum = 0;
  for (let i = start; i < end; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / Math.max(1, end - start));
}

/**
 * Linear chirp. Unlike a tone or a harmonic stack, its autocorrelation has a
 * single sharp peak, which is what makes it usable for measuring delay: a
 * periodic signal correlates equally well at every multiple of its period.
 */
export function chirp(
  seconds: number,
  startHz: number,
  endHz: number,
  amplitude = 0.4,
  sampleRate = SAMPLE_RATE,
): Float32Array {
  const n = Math.round(seconds * sampleRate);
  const out = new Float32Array(n);
  const sweep = (endHz - startHz) / (2 * seconds);
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    out[i] = amplitude * Math.sin(2 * Math.PI * (startHz * t + sweep * t * t));
  }
  return out;
}

/**
 * Voice segments separated by stretches of noise alone, which is what real
 * recordings look like. Needed for anything that measures a noise floor:
 * a continuous signal has no speech-free frames to measure one in.
 */
export function voiceWithGaps(
  seconds: number,
  voiceAmp = 0.3,
  noiseAmp = 0.04,
  seed = 13,
  sampleRate = SAMPLE_RATE,
): Float32Array {
  const n = Math.round(seconds * sampleRate);
  const out = noise(seconds, noiseAmp, seed, sampleRate).subarray(0, n);
  const voice = voiceLike(seconds, voiceAmp, sampleRate);
  const segment = Math.round(0.6 * sampleRate);
  const gap = Math.round(0.5 * sampleRate);

  for (let start = 0; start + segment < n; start += segment + gap) {
    for (let i = 0; i < segment; i++) {
      // Short fades so the segment edges are not clicks, which the VAD
      // would read as transient speech.
      const fade = Math.min(1, Math.min(i, segment - i) / 480);
      out[start + i] += voice[start + i] * fade;
    }
  }
  return out;
}
