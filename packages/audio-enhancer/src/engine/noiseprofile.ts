import { SAMPLE_RATE } from './constants';
import { FFT, hannWindow } from './fft';
import { toDb } from './gain';

/**
 * What the background noise in a recording is, measured without asking the
 * voice detector anything.
 *
 * Every other measurement in this engine leans on RNNoise's VAD: the noise
 * floor is the RMS of the frames it marked speech-free, the room control
 * ducks the gaps it found. That works until the VAD is wrong, and on the
 * recordings that need help most it *is* wrong. A phone recording of speech
 * in traffic reads 70% voiced, so there are barely any "speech-free" frames
 * to measure and the ones there are have rumble all over them.
 *
 * This takes the other route. Steady background noise is, by definition, the
 * part of the signal that is always there, so in any one FFT bin it is the
 * *floor* of that bin's level over time. Speech is loud but intermittent, so
 * it lifts a bin's mean and its upper quantiles while leaving the bottom of
 * the distribution alone. Taking a low quantile per bin therefore recovers
 * the noise spectrum whatever the VAD believes, and it sees noise sitting
 * underneath continuous speech, which a gap-based measurement never can.
 *
 * The estimate is a quantile, so it needs correcting before it is a level.
 * For stationary noise a bin's power is roughly exponentially distributed,
 * whose q-quantile sits at -ln(1-q) times its mean. At q = 0.15 that is a
 * factor of 6.2 in power, nearly 8 dB: uncorrected, the profile reads far
 * too quiet and anything built on it under-reacts by the same margin.
 */

/** Bin width is 48000/8192 = 5.9 Hz, fine enough to tell 50 Hz from 60. */
export const PROFILE_N_FFT = 8192;
/** Quantile of each bin's level over time that counts as the noise floor. */
export const PROFILE_QUANTILE = 0.15;
/** Quantile the floor is compared against to judge how steady a bin is. */
export const PROFILE_UPPER_QUANTILE = 0.85;
/**
 * Frames sampled from the file. A quantile needs tens of observations, not
 * thousands, and a ten-minute file at full overlap would be 112k frames of
 * 8192-point FFT for no extra accuracy. Long files are sampled evenly across
 * their whole length rather than from the start, so a noise source that only
 * appears halfway through still lands in the estimate.
 */
export const PROFILE_MAX_FRAMES = 512;
/** Ceiling on the reported spread, so a silent bin is a number not Infinity. */
const MAX_SPREAD_DB = 120;

export interface NoiseProfile {
  /** Per-bin noise magnitude, `nFft / 2 + 1` long. */
  magnitude: Float32Array;
  /**
   * How far each bin's upper quantile sits above its noise floor, dB. A bin
   * carrying nothing but steady noise barely moves and reads a few dB; one
   * carrying speech swings tens of dB.
   *
   * This is what separates a mains hum from a voice. Both are narrow tones
   * with harmonics, and on a static spectrum they look alike, which is how
   * an earlier version of this managed to report a male speaker's 105 Hz
   * pitch as mains hum. A hum is in every frame at the same level; a pitch
   * is not.
   */
  spreadDb: Float32Array;
  nFft: number;
  sampleRate: number;
  /** How many frames the quantile was taken over. */
  frames: number;
}

/**
 * Measures the stationary noise spectrum of a signal.
 *
 * Returns null for audio too short to analyse, which is the honest answer:
 * a quantile over three frames is not a noise floor.
 */
export function estimateNoiseProfile(
  channels: readonly Float32Array[],
  sampleRate: number = SAMPLE_RATE,
  nFft: number = PROFILE_N_FFT,
): NoiseProfile | null {
  const source = channels[0];
  const bins = nFft / 2 + 1;
  if (!source || source.length < nFft * 4) return null;

  // Half-overlap on a short file, spread out on a long one, so the cost is
  // bounded by PROFILE_MAX_FRAMES either way.
  const span = source.length - nFft;
  const stride = Math.max(
    nFft >> 1,
    Math.floor(span / Math.max(1, PROFILE_MAX_FRAMES - 1)),
  );
  const frames = Math.min(PROFILE_MAX_FRAMES, Math.floor(span / stride) + 1);
  if (frames < 8) return null;

  const fft = new FFT(nFft);
  const window = hannWindow(nFft);
  const re = new Float64Array(nFft);
  const im = new Float64Array(nFft);
  // Bin-major: the quantile is taken down each bin's column, so keeping a
  // bin's samples contiguous is the layout the sort wants.
  const power = new Float64Array(bins * frames);

  for (let f = 0; f < frames; f++) {
    const offset = f * stride;
    for (let i = 0; i < nFft; i++) {
      re[i] = source[offset + i] * window[i];
      im[i] = 0;
    }
    fft.transform(re, im);
    for (let k = 0; k < bins; k++) {
      power[k * frames + f] = re[k] * re[k] + im[k] * im[k];
    }
  }

  // See the header: a quantile of an exponential sits at -ln(1-q) of its
  // mean, and dividing that back out is what turns it into a level.
  const bias = -Math.log(1 - PROFILE_QUANTILE);
  const index = Math.min(frames - 1, Math.floor(frames * PROFILE_QUANTILE));
  const upper = Math.min(frames - 1, Math.floor(frames * PROFILE_UPPER_QUANTILE));
  const column = new Float64Array(frames);
  const magnitude = new Float32Array(bins);
  const spreadDb = new Float32Array(bins);
  // The analysis window and the transform both scale the result; dividing it
  // out keeps the profile on the same scale as the input samples.
  const scale = 2 / (nFft * 0.5);

  for (let k = 0; k < bins; k++) {
    column.set(power.subarray(k * frames, (k + 1) * frames));
    column.sort();
    const floorPower = column[index];
    magnitude[k] = Math.sqrt(floorPower / bias) * scale;
    // A bin that is silent at the lower quantile is as non-stationary as a
    // bin gets, so it has to read at the top of the range. Returning 0 for
    // the divide-by-zero would say the exact opposite, and a bin that falls
    // silent 15% of the time would have passed for a mains hum.
    spreadDb[k] =
      floorPower > 0
        ? Math.min(MAX_SPREAD_DB, 10 * Math.log10(column[upper] / floorPower))
        : column[upper] > 0
          ? MAX_SPREAD_DB
          : 0;
  }

  return { magnitude, spreadDb, nFft, sampleRate, frames };
}

/** What the noise mostly is. */
export type NoiseKind = 'quiet' | 'hum' | 'rumble' | 'hiss' | 'broadband';

/** How much of a problem it is, which is a different question to what it is. */
export type NoiseSeverity = 'none' | 'faint' | 'noticeable' | 'loud';

export interface NoiseReport {
  kind: NoiseKind;
  severity: NoiseSeverity;
  /** Level of the stationary noise across the whole band, dBFS. */
  levelDb: number;
  /**
   * Mains frequency the hum belongs to, 50 or 60, or null when there is no
   * hum. Reported rather than the bin that was actually loudest: a hum often
   * peaks on its third harmonic, and "180 Hz" sends someone hunting for a
   * problem that is really the 60 Hz supply.
   */
  humHz: number | null;
  /** The strongest tonal component found, Hz, hum or not. */
  humPeakHz: number | null;
  /** How far that tone stands above the broadband floor around it, dB. */
  humProminenceDb: number;
  /** Noise density below 160 Hz against the 160 Hz - 4 kHz middle, dB. */
  lowTiltDb: number;
  /** Noise density above 4 kHz against that same middle, dB. */
  highTiltDb: number;
}

/** Below this the background is too quiet to be worth naming. */
const QUIET_DBFS = -62;
/** A tone has to beat the floor around it by this much. */
const HUM_PROMINENCE_DB = 9;
/**
 * ...and be at least this steady. A mains hum sits at one level in every
 * frame; a voice pitch with the same shape on a static spectrum swings far
 * wider than this, which is what keeps a male speaker from being reported as
 * a 105 Hz hum.
 */
const HUM_MAX_SPREAD_DB = 14;
/** ...and be loud enough to hear at all. */
const HUM_MIN_DBFS = -66;
/** How much the noise bias correction inflates a deterministic tone, dB. */
const TONE_BIAS_DB = -10 * Math.log10(-Math.log(1 - PROFILE_QUANTILE));
/** Hum sits at a mains frequency or a harmonic of one. */
const MAINS = [50, 60];
const HUM_MAX_HZ = 500;
/**
 * Tolerance when matching a tone to a mains harmonic. Tight, because the
 * frequency is interpolated to a fraction of a bin and because anything
 * looser starts catching voice fundamentals: 105.5 Hz is 5.5 Hz from the
 * second harmonic of 50, and it is a person, not a transformer.
 */
const HUM_TOLERANCE_HZ = 1.5;

const RUMBLE_HI_HZ = 160;
const HISS_LO_HZ = 4000;
/** Tilt against the middle band that makes the noise predominantly one end. */
const DOMINANT_TILT_DB = 8;
/**
 * ...and it has to beat the other end by this much. A recording with room
 * rumble *and* hiss is neither, and picking whichever happens to be larger
 * would report it as a single problem the visitor cannot fix.
 */
const TILT_MARGIN_DB = 5;

/** Level boundaries between the severities, dBFS. */
const SEVERITY_DBFS: ReadonlyArray<readonly [NoiseSeverity, number]> = [
  ['loud', -38],
  ['noticeable', -50],
  ['faint', QUIET_DBFS],
];

/**
 * Mean power per bin in a band.
 *
 * Per bin, not summed, because the bands have wildly different widths: 4 kHz
 * to Nyquist is more than eighty times the span of 20 to 160 Hz, so summed
 * energy would call flat white noise "hiss" purely because most of the
 * spectrum is up there.
 */
function densityBetween(profile: NoiseProfile, loHz: number, hiHz: number): number {
  const binHz = profile.sampleRate / profile.nFft;
  const lo = Math.max(1, Math.ceil(loHz / binHz));
  const hi = Math.min(profile.magnitude.length - 1, Math.floor(hiHz / binHz));
  if (hi < lo) return 0;
  let sum = 0;
  for (let k = lo; k <= hi; k++) sum += profile.magnitude[k] * profile.magnitude[k];
  return sum / (hi - lo + 1);
}

function energyBetween(profile: NoiseProfile, loHz: number, hiHz: number): number {
  const binHz = profile.sampleRate / profile.nFft;
  const lo = Math.max(1, Math.ceil(loHz / binHz));
  const hi = Math.min(profile.magnitude.length - 1, Math.floor(hiHz / binHz));
  let sum = 0;
  for (let k = lo; k <= hi; k++) sum += profile.magnitude[k] * profile.magnitude[k];
  return sum;
}

const ratioDb = (a: number, b: number) =>
  a > 0 && b > 0 ? 10 * Math.log10(a / b) : 0;

interface Tone {
  hz: number;
  prominenceDb: number;
  levelDb: number;
  spreadDb: number;
}

/**
 * Finds the most prominent narrow tone, comparing each bin against the
 * median of a window around it rather than against its immediate
 * neighbours. A broadband hump is wide, so its own neighbourhood rises with
 * it and it never looks prominent; a mains hum is two or three bins wide
 * against a flat surround and stands out immediately.
 */
function findTone(profile: NoiseProfile): Tone {
  const binHz = profile.sampleRate / profile.nFft;
  const { magnitude, spreadDb } = profile;
  const last = Math.min(magnitude.length - 2, Math.floor(HUM_MAX_HZ / binHz));
  // Wide enough to straddle a tone without being swayed by it.
  const half = Math.max(4, Math.round(25 / binHz));
  const scratch = new Float64Array(half * 4);

  const best: Tone = { hz: 0, prominenceDb: 0, levelDb: -Infinity, spreadDb: 0 };

  for (let k = Math.max(2, Math.ceil(20 / binHz)); k <= last; k++) {
    if (magnitude[k] <= magnitude[k - 1] || magnitude[k] < magnitude[k + 1]) continue;
    let n = 0;
    for (let d = -half * 2; d <= half * 2; d++) {
      // The tone itself and its skirts are excluded from its own surround.
      if (Math.abs(d) <= 2) continue;
      const j = k + d;
      if (j < 1 || j >= magnitude.length || n >= scratch.length) continue;
      scratch[n++] = magnitude[j];
    }
    if (n < 8) continue;
    const surround = scratch.subarray(0, n);
    surround.sort();
    const median = surround[n >> 1];
    if (median <= 0) continue;
    const prominence = toDb(magnitude[k] / median);
    if (prominence <= best.prominenceDb) continue;

    // Parabolic interpolation on the log magnitudes. A bin is 5.9 Hz wide,
    // which is wider than the gap between 50 Hz hum and a 53 Hz anything, so
    // the peak has to be located inside its bin before it can be matched to
    // a mains frequency at all.
    const a = toDb(magnitude[k - 1]);
    const b = toDb(magnitude[k]);
    const c = toDb(magnitude[k + 1]);
    const denom = a - 2 * b + c;
    const shift = denom === 0 ? 0 : Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / denom));

    best.prominenceDb = prominence;
    best.hz = (k + shift) * binHz;
    // The profile carries the exponential bias correction, which is right
    // for noise-like bins and wrong by nearly 8 dB for a pure tone, whose
    // level is the same in every frame. A bin prominent enough to be here is
    // by definition not noise-like, so the correction comes back out before
    // its level is compared against an audibility threshold.
    best.levelDb = b - TONE_BIAS_DB;
    best.spreadDb = spreadDb[k];
  }

  return best;
}

/** The mains frequency `hz` sits on a harmonic of, or null. */
function mainsBaseOf(hz: number): number | null {
  for (const base of MAINS) {
    const harmonic = Math.round(hz / base);
    if (harmonic < 1) continue;
    if (Math.abs(hz - harmonic * base) <= HUM_TOLERANCE_HZ) return base;
  }
  return null;
}

function severityOf(levelDb: number): NoiseSeverity {
  for (const [severity, threshold] of SEVERITY_DBFS) {
    if (levelDb >= threshold) return severity;
  }
  return 'none';
}

/**
 * Names the background noise a profile describes.
 *
 * The order matters. A 50 Hz buzz is also, by band energy, "rumble", and
 * telling someone their recording has rumble when it has a mains hum sends
 * them to the wrong control: a hum needs a notch at one frequency, rumble
 * needs a high-pass across a range.
 */
export function describeNoise(profile: NoiseProfile): NoiseReport {
  const nyquist = profile.sampleRate / 2;
  const levelDb = toDb(Math.sqrt(energyBetween(profile, 20, nyquist)));

  const low = densityBetween(profile, 20, RUMBLE_HI_HZ);
  const mid = densityBetween(profile, RUMBLE_HI_HZ, HISS_LO_HZ);
  const high = densityBetween(profile, HISS_LO_HZ, nyquist);
  const lowTiltDb = ratioDb(low, mid);
  const highTiltDb = ratioDb(high, mid);

  const tone = findTone(profile);
  const mains =
    tone.prominenceDb >= HUM_PROMINENCE_DB &&
    tone.spreadDb <= HUM_MAX_SPREAD_DB &&
    tone.levelDb >= HUM_MIN_DBFS
      ? mainsBaseOf(tone.hz)
      : null;

  const severity = severityOf(levelDb);

  let kind: NoiseKind;
  if (severity === 'none') kind = 'quiet';
  else if (mains !== null) kind = 'hum';
  else if (lowTiltDb >= DOMINANT_TILT_DB && lowTiltDb - highTiltDb >= TILT_MARGIN_DB)
    kind = 'rumble';
  else if (highTiltDb >= DOMINANT_TILT_DB && highTiltDb - lowTiltDb >= TILT_MARGIN_DB)
    kind = 'hiss';
  else kind = 'broadband';

  return {
    kind,
    severity,
    levelDb,
    humHz: mains,
    humPeakHz: tone.hz > 0 ? tone.hz : null,
    humProminenceDb: tone.prominenceDb,
    lowTiltDb,
    highTiltDb,
  };
}

/**
 * Noise quiet enough that the preset's own blend is the right one.
 *
 * Below this the 10% of the original that `strength` keeps is inaudible, and
 * keeping it is what stops a clean recording sounding processed.
 */
export const STRENGTH_QUIET_DBFS = -50;
/** Noise bad enough that none of the original is worth keeping. */
export const STRENGTH_FULL_DBFS = -25;

/**
 * How far to push the denoise blend for a measured background.
 *
 * The presets keep a little of the original deliberately: `strength` 0.9
 * means the output is nine parts denoised to one part untouched, which
 * leaves some room tone and avoids the over-processed, underwater sound that
 * full suppression gives. That is the right trade on an ordinary recording.
 *
 * It is the wrong trade when the noise is louder than the voice. One part in
 * ten is only 20 dB down, so a background at -13 dBFS still arrives at -33,
 * and on the traffic recording that single tenth *was* the noise anyone
 * could still hear: at 0.9 the gaps measured -35.5 dBFS and the noise under
 * the speech -24.9, while at 1.0 the same file came back at -79.5 and -50.9.
 * Twenty-six dB of the complaint was one preset constant.
 *
 * So the blend follows the measurement, the way the rumble filter does.
 * Ordinary recordings keep their tenth; a recording drowning in noise gives
 * it up, because there is nothing in it worth keeping.
 */
export function suggestStrength(noise: NoiseReport, baseStrength: number): number {
  const { levelDb } = noise;
  if (!Number.isFinite(levelDb) || levelDb <= STRENGTH_QUIET_DBFS) return baseStrength;
  const reach = Math.min(
    1,
    (levelDb - STRENGTH_QUIET_DBFS) / (STRENGTH_FULL_DBFS - STRENGTH_QUIET_DBFS),
  );
  const suggested = baseStrength + (1 - baseStrength) * reach;
  // Never below what the preset asked for: this may only push harder.
  return Math.max(baseStrength, Math.min(1, suggested));
}
