import { Biquad } from './biquad';
import { BASS_HZ, CLARITY_HZ, WARMTH_HZ } from './types';
import { noiseFloorRms } from './measure';
import { DEFAULT_LIMITER, VOICE_COMPRESSOR, compress, limit } from './dynamics';
import { applyGain, clampInPlace, fromDb, normalizePeak, peakOf, toDb } from './gain';
import { integratedLoudness } from './loudness';
import { DEFAULT_ROOM, suppressRoom } from './room';
import type { RenderOptions, RenderResult, RnnoisePass } from './types';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Q values chosen to be broad: narrow bells on speech sound like a telephone. */
const CLARITY_Q = 0.9;
const WARMTH_Q = 0.8;

export interface RenderContext {
  /**
   * Integrated loudness of the untouched input. It never changes for a given
   * file, so measuring it once on load keeps every later render cheaper.
   */
  dryLufs?: number | null;
}

/**
 * The cheap stage, re-runnable on every control change.
 *
 * Signal chain, in order:
 *   1. blend the cached denoised signal against the original
 *   2. high-pass away rumble and DC
 *   3. tone: presence and body bells
 *   4. compressor, to lift quiet passages toward the loud ones
 *   5. makeup gain to a loudness or peak target
 *   6. brick-wall limiter
 *
 * Steps 4 to 6 are what turn a quiet, dull recording into a loud, clear one.
 * The compressor runs before makeup gain on purpose: compressing after the
 * gain stage would just undo it.
 */
export function render(
  dry: readonly Float32Array[],
  pass: RnnoisePass,
  options: RenderOptions,
  context: RenderContext = {},
): RenderResult {
  const { sampleRate } = pass;
  const strength = clamp01(options.strength);

  const out = dry.map((source, c) => {
    const wet = pass.wet[c];
    const mixed = new Float32Array(source.length);
    for (let i = 0; i < source.length; i++) {
      // Lerp, so strength 0 returns the original sample for sample.
      mixed[i] = source[i] + (wet[i] - source[i]) * strength;
    }
    return mixed;
  });

  const nyquist = sampleRate / 2;

  if (options.highPassHz > 0) {
    const freq = Math.min(options.highPassHz, nyquist * 0.98);
    const order = options.highPassOrder ?? 4;
    for (const ch of out) {
      for (const stage of Biquad.butterworthHighPass(sampleRate, freq, order)) {
        stage.processInPlace(ch);
      }
    }
  }

  // Measured here, before tone and makeup gain, so the number reported to
  // the user is the denoiser's own contribution and not inflated by EQ.
  const floorBefore = noiseFloorRms(dry, pass.vad, pass.frameSize);
  const floorAfter = noiseFloorRms(out, pass.vad, pass.frameSize);
  const noiseReductionDb =
    floorBefore === null || floorAfter === null
      ? null
      : toDb(floorBefore) - toDb(floorAfter);

  // Before the tone stage, so the bells are not shaping a tail that is
  // about to be pulled down anyway.
  const roomReductionDb = suppressRoom(out, pass.vad, pass.frameSize, sampleRate, {
    ...DEFAULT_ROOM,
    depthDb: options.roomDb ?? 0,
  });

  if (options.bassDb) {
    const corner = Math.min(options.bassHz || BASS_HZ, nyquist * 0.9);
    for (const ch of out) {
      Biquad.lowShelf(sampleRate, corner, options.bassDb).processInPlace(ch);
    }
  }

  if (options.clarityDb !== 0) {
    const freq = Math.min(CLARITY_HZ, nyquist * 0.9);
    for (const ch of out) {
      Biquad.peaking(sampleRate, freq, CLARITY_Q, options.clarityDb)
        .processInPlace(ch);
    }
  }

  if (options.warmthDb !== 0) {
    for (const ch of out) {
      Biquad.peaking(sampleRate, WARMTH_HZ, WARMTH_Q, options.warmthDb)
        .processInPlace(ch);
    }
  }

  const compressorReductionDb = options.compress
    ? compress(out, sampleRate, VOICE_COMPRESSOR)
    : 0;

  let gainAppliedDb = 0;
  if (options.levelMode === 'loudness') {
    const current = integratedLoudness(out, sampleRate);
    if (current !== null) {
      const wanted = options.targetLufs - current;
      // Only ever capped, never floored: pulling a too-loud file down is
      // always safe, pushing a silent one up is not.
      gainAppliedDb = Math.min(wanted, options.maxGainDb);
      applyGain(out, fromDb(gainAppliedDb));
    }
  } else if (options.levelMode === 'peak') {
    const maxGain = fromDb(options.maxGainDb);
    gainAppliedDb = toDb(normalizePeak(out, options.targetPeak, maxGain));
  }

  const limiterReductionDb = options.limiter
    ? limit(out, sampleRate, DEFAULT_LIMITER)
    : 0;

  // Backstop: without a limiter, makeup gain can push past full scale and
  // the export encoders would wrap instead of clip.
  clampInPlace(out);

  const dryLufs =
    context.dryLufs !== undefined
      ? context.dryLufs
      : integratedLoudness(dry, sampleRate);

  return {
    channels: out,
    sampleRate,
    noiseReductionDb,
    lufsBefore: dryLufs,
    lufsAfter: integratedLoudness(out, sampleRate),
    gainAppliedDb,
    compressorReductionDb,
    limiterReductionDb,
    roomReductionDb,
    peak: peakOf(out),
  };
}
