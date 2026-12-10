import { SAMPLE_RATE } from './constants';

/**
 * Monophonic pitch tracking with YIN.
 *
 * Plain autocorrelation picks the octave above roughly as often as the true
 * fundamental on a voice, because a harmonic stack correlates nearly as well
 * at half the period. YIN's cumulative mean normalised difference is
 * specifically the fix for that, and octave errors are the one failure mode
 * that makes pitch correction sound broken rather than imperfect: the voice
 * leaps an octave for a frame and the shifter faithfully follows.
 */

/** Window must span two periods of the lowest pitch tracked. */
export const PITCH_WINDOW = 2048;
/** ~5.3 ms at 48 kHz: fine enough to follow a fast run. */
export const PITCH_HOP = 256;

/** Human voice, generously bounded. */
export const MIN_PITCH_HZ = 65;
export const MAX_PITCH_HZ = 1000;

/** d'(τ) below this counts as a period. Lower is stricter. */
const YIN_THRESHOLD = 0.15;

export interface PitchFrame {
  /** Centre of the analysis window, in samples. */
  at: number;
  /** Detected fundamental in Hz, or null when nothing periodic was found. */
  hz: number | null;
  /** 0..1. Low means unvoiced, noisy, or silent. */
  confidence: number;
  /** RMS of the window, for voicing decisions. */
  level: number;
}

export interface PitchTrack {
  frames: PitchFrame[];
  hop: number;
  sampleRate: number;
}

/**
 * Runs YIN over one window and returns the period in samples, fractional.
 * Returns 0 when no candidate passed.
 */
function yinPeriod(
  buffer: Float32Array,
  offset: number,
  size: number,
  minTau: number,
  maxTau: number,
  scratch: Float32Array,
): { tau: number; clarity: number } {
  const half = size >> 1;
  const tauMax = Math.min(maxTau, half);

  // Squared difference between the window and itself delayed by tau.
  for (let tau = 0; tau < tauMax; tau++) {
    let sum = 0;
    for (let i = 0; i < half; i++) {
      const delta = buffer[offset + i] - buffer[offset + i + tau];
      sum += delta * delta;
    }
    scratch[tau] = sum;
  }

  // Cumulative mean normalisation. This is the step that suppresses the
  // spurious dip at half the true period.
  scratch[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau < tauMax; tau++) {
    runningSum += scratch[tau];
    scratch[tau] = runningSum === 0 ? 1 : (scratch[tau] * tau) / runningSum;
  }

  // First dip below the threshold, walked down to its local minimum, rather
  // than the global minimum: the global one is usually an octave too low.
  let tau = -1;
  for (let t = minTau; t < tauMax; t++) {
    if (scratch[t] < YIN_THRESHOLD) {
      while (t + 1 < tauMax && scratch[t + 1] < scratch[t]) t++;
      tau = t;
      break;
    }
  }

  if (tau === -1) {
    // Nothing crossed the threshold; fall back to the best dip so a caller
    // can still see how unconvincing it was.
    let best = minTau;
    for (let t = minTau; t < tauMax; t++) {
      if (scratch[t] < scratch[best]) best = t;
    }
    return { tau: best, clarity: 1 - scratch[best] };
  }

  // Parabolic interpolation around the dip: without it the detected pitch
  // moves in visible steps, which the ear hears as a warble.
  let refined = tau;
  if (tau > 0 && tau + 1 < tauMax) {
    const a = scratch[tau - 1];
    const b = scratch[tau];
    const c = scratch[tau + 1];
    const denom = 2 * (2 * b - a - c);
    if (denom !== 0) refined = tau + (c - a) / denom;
  }

  return { tau: refined, clarity: 1 - scratch[tau] };
}

export interface PitchOptions {
  minHz?: number;
  maxHz?: number;
  /** Windows quieter than this are reported unvoiced. */
  silenceLevel?: number;
}

export function detectPitch(
  channel: Float32Array,
  sampleRate: number = SAMPLE_RATE,
  options: PitchOptions = {},
): PitchTrack {
  const minHz = options.minHz ?? MIN_PITCH_HZ;
  const maxHz = options.maxHz ?? MAX_PITCH_HZ;
  const silenceLevel = options.silenceLevel ?? 1e-4;

  const minTau = Math.max(2, Math.floor(sampleRate / maxHz));
  const maxTau = Math.min(PITCH_WINDOW >> 1, Math.ceil(sampleRate / minHz));
  const scratch = new Float32Array(PITCH_WINDOW >> 1);
  const frames: PitchFrame[] = [];

  for (let offset = 0; offset + PITCH_WINDOW <= channel.length; offset += PITCH_HOP) {
    let sum = 0;
    for (let i = 0; i < PITCH_WINDOW; i++) {
      const v = channel[offset + i];
      sum += v * v;
    }
    const level = Math.sqrt(sum / PITCH_WINDOW);
    const at = offset + (PITCH_WINDOW >> 1);

    if (level < silenceLevel) {
      frames.push({ at, hz: null, confidence: 0, level });
      continue;
    }

    const { tau, clarity } = yinPeriod(
      channel, offset, PITCH_WINDOW, minTau, maxTau, scratch,
    );
    const hz = tau > 0 ? sampleRate / tau : 0;
    const inRange = hz >= minHz && hz <= maxHz;
    const confidence = inRange ? Math.max(0, Math.min(1, clarity)) : 0;

    frames.push({
      at,
      hz: inRange && confidence > 0.5 ? hz : null,
      confidence,
      level,
    });
  }

  return { frames, hop: PITCH_HOP, sampleRate };
}

/** Semitone distance between two frequencies. */
export const hzToSemitones = (from: number, to: number): number =>
  12 * Math.log2(to / from);

/** MIDI note number for a frequency, A4 = 69 = 440 Hz. */
export const hzToMidi = (hz: number): number => 69 + 12 * Math.log2(hz / 440);

export const midiToHz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);
