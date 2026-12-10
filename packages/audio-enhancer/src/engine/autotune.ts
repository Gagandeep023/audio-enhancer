import { SAMPLE_RATE } from './constants';
import {
  PITCH_HOP,
  detectPitch,
  hzToMidi,
  midiToHz,
  type PitchTrack,
} from './pitch';
import { shiftPitch } from './psola';
import { snapToScale, type KeyName, type ScaleName } from './scales';

export interface AutotuneOptions {
  key: KeyName;
  scale: ScaleName;
  /** 0 = untouched, 1 = pinned to the note. */
  strength: number;
  /**
   * How quickly the correction engages, ms. Near zero gives the hard,
   * stepped effect; 40 to 120 ms sounds like a singer who is simply in tune.
   */
  retuneMs: number;
  /** Notes already within this many cents are left alone. */
  toleranceCents: number;
  /**
   * How much of the original fast pitch movement survives, 0 to 1.
   * Correction with none of it left sounds synthetic, because vibrato is
   * exactly the wobble the quantiser wants to flatten.
   */
  vibratoKeep: number;
  /** Safety cap, semitones. */
  maxShiftSemitones: number;
}

export const DEFAULT_AUTOTUNE: AutotuneOptions = {
  key: 'C',
  scale: 'chromatic',
  strength: 0.8,
  retuneMs: 60,
  toleranceCents: 15,
  vibratoKeep: 0.4,
  maxShiftSemitones: 4,
};

export interface AutotuneResult {
  channels: Float32Array[];
  /** Per-frame correction applied, in cents. Null where nothing was voiced. */
  correctionCents: Array<number | null>;
  /** Fraction of frames that were voiced enough to correct. */
  voicedFraction: number;
  /** Mean absolute correction over corrected frames, cents. */
  meanCorrectionCents: number;
  track: PitchTrack;
}

/** Vibrato sits around 4-7 Hz; this separates it from the intended note. */
const VIBRATO_CUTOFF_HZ = 2.5;

/**
 * Pulls a voice onto the nearest note of a scale.
 *
 * The pitch curve is split before quantising: a slow part that carries the
 * note being sung, and a fast part that carries vibrato and the scoops into
 * notes. Only the slow part is snapped, and the fast part is added back
 * according to `vibratoKeep`. Quantising the raw curve instead flattens
 * vibrato into a dead tone, which is the main reason cheap pitch correction
 * sounds artificial.
 */
export function autotune(
  channels: readonly Float32Array[],
  options: AutotuneOptions = DEFAULT_AUTOTUNE,
  sampleRate: number = SAMPLE_RATE,
): AutotuneResult {
  if (channels.length === 0) {
    return {
      channels: [],
      correctionCents: [],
      voicedFraction: 0,
      meanCorrectionCents: 0,
      track: { frames: [], hop: PITCH_HOP, sampleRate },
    };
  }

  // Pitch is tracked once, on the first channel: a stereo recording of one
  // voice must be corrected identically on both sides or it will phase.
  const track = detectPitch(channels[0], sampleRate);
  const frames = track.frames;
  const frameRate = sampleRate / track.hop;

  const strength = Math.max(0, Math.min(1, options.strength));
  const tolerance = options.toleranceCents / 100;
  const vibratoKeep = Math.max(0, Math.min(1, options.vibratoKeep));

  // One-pole smoothers, in frames.
  const slowCoef = Math.exp((-2 * Math.PI * VIBRATO_CUTOFF_HZ) / frameRate);
  const retuneCoef =
    options.retuneMs <= 0 ? 0 : Math.exp(-1 / ((options.retuneMs / 1000) * frameRate));

  const targetMidi = new Float32Array(frames.length);
  const correctionCents: Array<number | null> = new Array(frames.length).fill(null);

  let slow = 0;
  let haveSlow = false;
  let applied = 0;
  let voiced = 0;
  let totalCorrection = 0;

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    if (frame.hz === null) {
      haveSlow = false;
      applied = 0;
      targetMidi[i] = 0;
      continue;
    }

    voiced++;
    const midi = hzToMidi(frame.hz);
    if (!haveSlow) {
      slow = midi;
      haveSlow = true;
    } else {
      slow = midi + (slow - midi) * slowCoef;
    }
    const vibrato = midi - slow;

    const snapped = snapToScale(slow, options.key, options.scale);
    let error = snapped - slow;
    // Inside the dead zone the note is already in tune; moving it would only
    // remove expression.
    if (Math.abs(error) < tolerance) error = 0;

    const wanted = error * strength;
    // Retune speed: the correction ramps in rather than stepping, which is
    // the difference between "in tune" and the hard robotic effect.
    applied = wanted + (applied - wanted) * retuneCoef;

    const corrected = slow + applied + vibrato * vibratoKeep;
    targetMidi[i] = corrected;
    const cents = (corrected - midi) * 100;
    correctionCents[i] = cents;
    totalCorrection += Math.abs(cents);
  }

  const targetAt = (sample: number, detectedHz: number): number | null => {
    const index = Math.round(sample / track.hop);
    const frame = frames[Math.max(0, Math.min(frames.length - 1, index))];
    if (!frame || frame.hz === null) return null;
    const midi = targetMidi[Math.max(0, Math.min(targetMidi.length - 1, index))];
    if (midi === 0) return null;
    const hz = midiToHz(midi);
    // Guard against a detection glitch asking for an absurd jump.
    return Number.isFinite(hz) && hz > 0 ? hz : detectedHz;
  };

  const out = channels.map((channel) =>
    shiftPitch(
      channel,
      track,
      { targetHzAt: targetAt, maxShiftSemitones: options.maxShiftSemitones },
      sampleRate,
    ),
  );

  return {
    channels: out,
    correctionCents,
    voicedFraction: frames.length ? voiced / frames.length : 0,
    meanCorrectionCents: voiced ? totalCorrection / voiced : 0,
    track,
  };
}
