import { fromDb, toDb } from './gain';

/**
 * Level processors for the enhancement chain. Both are stereo-linked: the
 * detector reads the loudest channel and the same gain goes to all of them,
 * so the stereo image doesn't wander when one side is louder.
 */

export interface CompressorOptions {
  /** Level above which gain reduction starts, dBFS. */
  thresholdDb: number;
  /** 3 means 3 dB in, 1 dB out above the threshold. */
  ratio: number;
  /** Width of the soft transition around the threshold, dB. */
  kneeDb: number;
  attackMs: number;
  releaseMs: number;
}

export const VOICE_COMPRESSOR: CompressorOptions = {
  thresholdDb: -26,
  ratio: 3,
  kneeDb: 8,
  attackMs: 8,
  releaseMs: 140,
};

/** One-pole smoothing coefficient for a given time constant. */
function coefficient(timeMs: number, sampleRate: number): number {
  if (timeMs <= 0) return 0;
  return Math.exp(-1 / ((timeMs / 1000) * sampleRate));
}

/**
 * Evens out level so quiet passages come up without the loud ones clipping.
 * Deliberately has no makeup gain: the loudness stage that follows sets the
 * final level, and two makeup stages in series just fight each other.
 *
 * Returns the peak gain reduction applied, in dB.
 */
export function compress(
  channels: readonly Float32Array[],
  sampleRate: number,
  options: CompressorOptions = VOICE_COMPRESSOR,
): number {
  if (channels.length === 0) return 0;
  const length = channels[0].length;
  const { thresholdDb, ratio, kneeDb, attackMs, releaseMs } = options;
  if (ratio <= 1) return 0;

  const attack = coefficient(attackMs, sampleRate);
  const release = coefficient(releaseMs, sampleRate);
  const slope = 1 - 1 / ratio;
  const halfKnee = kneeDb / 2;

  let reductionDb = 0;
  let maxReductionDb = 0;

  for (let i = 0; i < length; i++) {
    let detector = 0;
    for (const ch of channels) {
      const v = Math.abs(ch[i]);
      if (v > detector) detector = v;
    }

    const over = toDb(detector) - thresholdDb;
    let target: number;
    if (over <= -halfKnee) {
      target = 0;
    } else if (over >= halfKnee) {
      target = over * slope;
    } else {
      // Quadratic soft knee: continuous in value and slope at both corners.
      const x = over + halfKnee;
      target = (slope * x * x) / (2 * kneeDb);
    }

    const smoothing = target > reductionDb ? attack : release;
    reductionDb = target + (reductionDb - target) * smoothing;
    if (reductionDb > maxReductionDb) maxReductionDb = reductionDb;

    if (reductionDb > 0.0001) {
      const gain = fromDb(-reductionDb);
      for (const ch of channels) ch[i] *= gain;
    }
  }

  return maxReductionDb;
}

export interface LimiterOptions {
  /** Peak ceiling, linear. 0.99 leaves headroom for lossy encoders. */
  ceiling: number;
  /** How far ahead the gain starts backing off, ms. */
  attackMs: number;
  /** How fast gain recovers after a peak, ms. */
  releaseMs: number;
}

export const DEFAULT_LIMITER: LimiterOptions = {
  ceiling: 0.99,
  attackMs: 3,
  releaseMs: 80,
};

/**
 * Brick-wall limiter with zero added latency.
 *
 * Offline we can see the whole signal, so instead of a delay line the gain
 * curve is smoothed backwards for attack (the gain is already down when the
 * peak arrives) and forwards for release. Both passes only ever lower the
 * gain, so the ceiling can't be exceeded afterwards.
 *
 * Returns the peak gain reduction applied, in dB.
 */
export function limit(
  channels: readonly Float32Array[],
  sampleRate: number,
  options: LimiterOptions = DEFAULT_LIMITER,
): number {
  if (channels.length === 0) return 0;
  const length = channels[0].length;
  if (length === 0) return 0;

  const { ceiling, attackMs, releaseMs } = options;
  const gainCurve = new Float32Array(length);

  let needsWork = false;
  for (let i = 0; i < length; i++) {
    let peak = 0;
    for (const ch of channels) {
      const v = Math.abs(ch[i]);
      if (v > peak) peak = v;
    }
    if (peak > ceiling) {
      gainCurve[i] = ceiling / peak;
      needsWork = true;
    } else {
      gainCurve[i] = 1;
    }
  }
  if (!needsWork) return 0;

  // Max dB the gain may climb per sample, derived from each time constant.
  const perSample = (timeMs: number) =>
    fromDb(20 / Math.max((timeMs / 1000) * sampleRate, 1));

  const attackStep = perSample(attackMs);
  for (let i = length - 2; i >= 0; i--) {
    const bound = gainCurve[i + 1] * attackStep;
    if (gainCurve[i] > bound) gainCurve[i] = bound;
  }

  const releaseStep = perSample(releaseMs);
  for (let i = 1; i < length; i++) {
    const bound = gainCurve[i - 1] * releaseStep;
    if (gainCurve[i] > bound) gainCurve[i] = bound;
  }

  let minGain = 1;
  for (let i = 0; i < length; i++) {
    const g = gainCurve[i];
    if (g < minGain) minGain = g;
    if (g < 1) {
      for (const ch of channels) ch[i] *= g;
    }
  }

  return -toDb(minGain);
}
