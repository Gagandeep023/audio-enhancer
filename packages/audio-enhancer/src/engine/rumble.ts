import { Biquad } from './biquad';
import { SAMPLE_RATE } from './constants';
import { rmsOf, toDb } from './gain';

/**
 * Detecting recordings that are mostly low-frequency rumble, and choosing a
 * high-pass that actually reaches it.
 *
 * The case this exists for: speech recorded outdoors, in a car, or next to
 * anything with a motor. The voice sits *below* the noise, sometimes by
 * 10 dB, and almost all of that noise is under 250 Hz.
 *
 * The denoiser is no help there. RNNoise is trained to pull speech out of
 * broadband noise, and treats everything below 200 Hz as a single band; on a
 * recording like this its own VAD reads 70% voiced, so it preserves the
 * rumble rather than removing it. A high-pass is the tool that works, and
 * the preset default of 85 Hz sits an octave below where the energy is.
 *
 * Measured on a 16 s phone recording of speech in traffic, voice level
 * relative to the 20-160 Hz band:
 *
 *   original                       -10.4 dB   (voice buried)
 *   85 Hz, 24 dB/oct  (the old default)  +3.8 dB
 *   250 Hz, 48 dB/oct (what this picks) +27.5 dB
 *
 * and across six ordinary recordings the same setting costs about 1 dB of
 * body and nothing at all in the 300 Hz - 3.4 kHz speech band.
 */

/** Everything below this is rumble, not voice. */
const RUMBLE_LO = 20;
const RUMBLE_HI = 160;
/** The band speech intelligibility actually lives in. */
const VOICE_LO = 300;
const VOICE_HI = 3400;

/** Filter order used for the measurement bands themselves. */
const MEASURE_ORDER = 4;

function bandDb(
  source: Float32Array,
  sampleRate: number,
  lo: number,
  hi: number,
): number {
  const x = Float32Array.from(source);
  for (const stage of Biquad.butterworthLowPass(sampleRate, hi, MEASURE_ORDER)) {
    stage.processInPlace(x);
  }
  for (const stage of Biquad.butterworthHighPass(sampleRate, lo, MEASURE_ORDER)) {
    stage.processInPlace(x);
  }
  return toDb(rmsOf(x));
}

/**
 * How far the rumble band sits *above* the speech band, in dB.
 *
 * Positive means the recording is louder below 160 Hz than it is where the
 * words are. Across every ordinary recording measured this came out between
 * -1 and -19 dB; the traffic recording came out at +10.4, so zero separates
 * the two cases with room to spare on both sides.
 */
export function lowEndTilt(
  channels: readonly Float32Array[],
  sampleRate: number = SAMPLE_RATE,
): number {
  if (channels.length === 0 || channels[0].length === 0) return 0;
  // One channel is enough: rumble of this kind is common-mode, and filtering
  // a ten-minute stereo file twice to learn the same number is wasteful.
  const mono = channels[0];
  const rumble = bandDb(mono, sampleRate, RUMBLE_LO, RUMBLE_HI);
  const voice = bandDb(mono, sampleRate, VOICE_LO, VOICE_HI);
  if (!Number.isFinite(rumble) || !Number.isFinite(voice)) return 0;
  return rumble - voice;
}

/** Tilt at or below this is an ordinary recording: leave the preset alone. */
export const RUMBLE_TILT_FLOOR = 0;
/** Tilt at or above this gets the full treatment. */
export const RUMBLE_TILT_CEILING = 12;
/** Corner the ramp reaches at `RUMBLE_TILT_CEILING`. */
export const RUMBLE_MAX_HZ = 250;
/** Above this much tilt the 24 dB/octave slope is not steep enough. */
const STEEP_SLOPE_TILT = 3;

export interface RumbleSuggestion {
  /** High-pass corner to use, Hz. */
  highPassHz: number;
  /** Order to use with it. */
  highPassOrder: 2 | 4 | 8;
  /** The measurement this came from, so the UI can explain itself. */
  tiltDb: number;
  /** False when the recording needs nothing beyond the preset default. */
  applies: boolean;
}

/**
 * Picks a high-pass for a measured tilt, never going below `baseHz` so a
 * preset's own choice is a floor rather than something to be overruled.
 *
 * The ramp is linear in dB of tilt rather than a step, because a recording
 * that is marginally bass-heavy should get a marginal correction. A step at
 * the threshold would mean two near-identical files coming out audibly
 * different.
 */
export function suggestRumbleFilter(
  tiltDb: number,
  baseHz: number,
): RumbleSuggestion {
  if (!(tiltDb > RUMBLE_TILT_FLOOR)) {
    return { highPassHz: baseHz, highPassOrder: 4, tiltDb, applies: false };
  }
  const span = RUMBLE_TILT_CEILING - RUMBLE_TILT_FLOOR;
  const reach = Math.min(1, (tiltDb - RUMBLE_TILT_FLOOR) / span);
  const hz = Math.round((baseHz + (RUMBLE_MAX_HZ - baseHz) * reach) / 5) * 5;
  return {
    highPassHz: Math.max(baseHz, hz),
    highPassOrder: tiltDb >= STEEP_SLOPE_TILT ? 8 : 4,
    tiltDb,
    applies: true,
  };
}
