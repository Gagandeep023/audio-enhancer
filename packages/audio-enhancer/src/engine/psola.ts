import { SAMPLE_RATE } from './constants';
import type { PitchTrack } from './pitch';

/**
 * Time-domain pitch shifting by PSOLA (pitch synchronous overlap-add).
 *
 * Chosen over a phase vocoder because this only ever has to handle one
 * voice. A phase vocoder smears transients and gives the hollow, flanged
 * quality everyone recognises as "processed"; PSOLA cuts the waveform at
 * period boundaries and re-spaces the pieces, so for the small shifts that
 * pitch correction needs it is close to transparent, and it preserves
 * formants for free — the segments themselves are never resampled, so the
 * vocal tract resonances stay where they were and the voice does not turn
 * into a chipmunk.
 */

/** Windows span two periods so consecutive Hann windows sum to unity. */
const PERIODS_PER_GRAIN = 2;
/** How far a mark may be nudged to land on a waveform peak, as a fraction of the period. */
const SNAP_FRACTION = 0.25;
/** Below this the frame is unvoiced and gets copied rather than resynthesised. */
const VOICED_CONFIDENCE = 0.5;

export interface ShiftOptions {
  /**
   * Target frequency at a given sample, or null to leave that moment alone.
   * Returning null is how unvoiced audio and anything below the correction
   * threshold passes through untouched.
   */
  targetHzAt: (sample: number, detectedHz: number) => number | null;
  /** Hard ceiling on the shift, in semitones, as a safety net. */
  maxShiftSemitones?: number;
}

/** Per-sample pitch, linearly interpolated between analysis frames. */
function buildPitchCurve(track: PitchTrack, length: number): Float32Array {
  const curve = new Float32Array(length);
  const { frames } = track;
  if (frames.length === 0) return curve;

  let index = 0;
  for (let i = 0; i < length; i++) {
    while (index + 1 < frames.length && frames[index + 1].at <= i) index++;
    const a = frames[index];
    const b = frames[Math.min(index + 1, frames.length - 1)];
    const voicedA = a.hz !== null && a.confidence >= VOICED_CONFIDENCE;
    const voicedB = b.hz !== null && b.confidence >= VOICED_CONFIDENCE;

    if (!voicedA && !voicedB) {
      curve[i] = 0;
    } else if (voicedA && voicedB && b.at > a.at) {
      const t = (i - a.at) / (b.at - a.at);
      curve[i] = a.hz! + (b.hz! - a.hz!) * Math.max(0, Math.min(1, t));
    } else {
      curve[i] = (voicedA ? a.hz : b.hz) as number;
    }
  }
  return curve;
}

/**
 * Places one analysis mark per period, nudged onto the nearest waveform
 * peak. Cutting on peaks rather than arbitrary phase keeps the overlap-add
 * coherent; cutting mid-cycle is what produces a buzzy, metallic result.
 */
function findMarks(
  input: Float32Array,
  pitch: Float32Array,
  sampleRate: number,
): number[] {
  const marks: number[] = [];
  let at = 0;

  while (at < input.length) {
    const hz = pitch[at | 0];
    if (hz <= 0) {
      // Unvoiced: step by a nominal period so marks stay roughly even.
      at += sampleRate / 120;
      continue;
    }
    const period = sampleRate / hz;
    const span = Math.max(1, Math.round(period * SNAP_FRACTION));
    const from = Math.max(0, Math.round(at) - span);
    const to = Math.min(input.length - 1, Math.round(at) + span);

    let best = Math.round(at);
    let bestValue = -Infinity;
    for (let i = from; i <= to; i++) {
      if (input[i] > bestValue) {
        bestValue = input[i];
        best = i;
      }
    }
    marks.push(best);
    at = best + period;
  }
  return marks;
}

/** Index of the mark closest to `position`, by binary search. */
function nearestMark(marks: number[], position: number): number {
  let lo = 0;
  let hi = marks.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (marks[mid] < position) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(marks[lo - 1] - position) <= Math.abs(marks[lo] - position)) {
    return lo - 1;
  }
  return lo;
}

/**
 * Shifts pitch while keeping the original duration.
 *
 * Output length equals input length: periods are repeated when the target
 * is higher than the source and skipped when it is lower, which is what
 * lets the pitch move without the timing moving with it.
 */
export function shiftPitch(
  input: Float32Array,
  track: PitchTrack,
  options: ShiftOptions,
  sampleRate: number = SAMPLE_RATE,
): Float32Array {
  const length = input.length;
  const output = new Float32Array(length);
  if (length === 0) return output;

  const maxShift = options.maxShiftSemitones ?? 12;
  const pitch = buildPitchCurve(track, length);
  const marks = findMarks(input, pitch, sampleRate);
  if (marks.length < 2) return Float32Array.from(input);

  // Window energy is accumulated alongside the signal so the overlap-add can
  // be normalised. Without it, a changing overlap ratio modulates loudness
  // and the result pumps in time with the correction.
  const envelope = new Float32Array(length);

  let position = marks[0];
  let guard = 0;
  const limit = length * 4;

  while (position < length && guard++ < limit) {
    const index = Math.max(0, Math.min(length - 1, Math.round(position)));
    const detected = pitch[index];

    if (detected <= 0) {
      // Unvoiced: step forward without resynthesis, and let the copy below
      // fill this region.
      position += sampleRate / 120;
      continue;
    }

    const requested = options.targetHzAt(index, detected);
    let target = requested ?? detected;
    const semitones = 12 * Math.log2(target / detected);
    if (semitones > maxShift) target = detected * 2 ** (maxShift / 12);
    else if (semitones < -maxShift) target = detected * 2 ** (-maxShift / 12);

    const sourceMark = marks[nearestMark(marks, position)];
    const period = sampleRate / detected;
    const grain = Math.max(8, Math.round(period * PERIODS_PER_GRAIN));
    const half = grain >> 1;

    for (let i = -half; i < half; i++) {
      const from = sourceMark + i;
      const to = Math.round(position) + i;
      if (from < 0 || from >= length || to < 0 || to >= length) continue;
      // Hann: two of them, a period apart, sum to a constant.
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + half)) / grain);
      output[to] += input[from] * w;
      envelope[to] += w;
    }

    position += sampleRate / target;
  }

  // Normalise where grains landed; pass the original through where none did,
  // which covers unvoiced stretches and the head and tail.
  for (let i = 0; i < length; i++) {
    if (envelope[i] > 1e-3) output[i] /= envelope[i];
    else output[i] = input[i];
  }

  return output;
}
