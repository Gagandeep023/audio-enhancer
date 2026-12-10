/**
 * Pitch correction.
 *
 * Its own entry because pitch tracking and PSOLA are substantial code that
 * only matters if you actually want to retune a voice.
 */

export {
  DEFAULT_AUTOTUNE,
  autotune,
  type AutotuneOptions,
  type AutotuneResult,
} from './engine/autotune';

export {
  KEYS,
  SCALES,
  SCALE_LABELS,
  midiToName,
  snapToScale,
  type KeyName,
  type ScaleName,
} from './engine/scales';

export {
  detectPitch,
  hzToMidi,
  hzToSemitones,
  midiToHz,
  type PitchFrame,
  type PitchTrack,
} from './engine/pitch';

export { shiftPitch, type ShiftOptions } from './engine/psola';
