/**
 * @gagandeep023/audio-enhancer
 *
 * The signal processing core. Nothing here touches the DOM or Web Audio, so
 * it runs unchanged in a browser, a worker, or Node — which is what makes
 * batch-processing files from a CLI possible.
 *
 * Browser-only helpers live behind the `./media`, `./worker` and `./audio`
 * subpaths so importing this entry never drags them in.
 *
 * This entry has **no third-party dependencies at all**: everything here is
 * hand-written, so importing it costs only what you use.
 *
 * The two capabilities backed by someone else's code are deliberately held
 * behind their own subpaths — the RNNoise pass at `./denoise` (1.9 MB) and
 * the MP3 encoder at `./encode` (260 KB). Both libraries run side effects on
 * import, so a bundler cannot shake them out once they are referenced
 * anywhere in the graph. Gating them means code that only wants the loudness
 * meter or the limiter never pays for a neural net or an MP3 encoder.
 */

export {
  FRAME_SIZE,
  FRAMES_PER_SECOND,
  INT16_SCALE,
  RNNOISE_DELAY,
  SAMPLE_RATE,
  SILENCE_VAD_THRESHOLD,
} from './engine/constants';

export {
  BASS_HZ,
  BASS_HZ_MAX,
  BASS_HZ_MIN,
  CLARITY_HZ,
  DEFAULT_OPTIONS,
  PRESET_NAMES,
  PRESETS,
  WARMTH_HZ,
  type LevelMode,
  type PresetName,
  type RenderOptions,
  type RenderResult,
  type RnnoisePass,
} from './engine/types';

export { noiseFloorRms } from './engine/measure';
export {
  PROFILE_MAX_FRAMES,
  PROFILE_N_FFT,
  PROFILE_QUANTILE,
  STRENGTH_FULL_DBFS,
  STRENGTH_QUIET_DBFS,
  describeNoise,
  estimateNoiseProfile,
  suggestStrength,
  type NoiseKind,
  type NoiseProfile,
  type NoiseReport,
  type NoiseSeverity,
} from './engine/noiseprofile';
export {
  RUMBLE_MAX_HZ,
  RUMBLE_TILT_CEILING,
  RUMBLE_TILT_FLOOR,
  lowEndTilt,
  suggestRumbleFilter,
  type RumbleSuggestion,
} from './engine/rumble';
export { render, type RenderContext } from './engine/render';

export { Biquad } from './engine/biquad';
export {
  applyGain,
  clampInPlace,
  fromDb,
  normalizePeak,
  peakOf,
  rmsOf,
  toDb,
} from './engine/gain';
export {
  DEFAULT_LIMITER,
  VOICE_COMPRESSOR,
  compress,
  limit,
  type CompressorOptions,
  type LimiterOptions,
} from './engine/dynamics';
export { integratedLoudness, kWeight } from './engine/loudness';
export { DEFAULT_ROOM, suppressRoom, type RoomOptions } from './engine/room';

// WAV stays here: it is a hand-written reader/writer with no dependencies.
export { decodeWav, encodeWav, type DecodedWav, type WavBitDepth } from './engine/wav';

export {
  CONVERTER_SAMPLE_RATE,
  SPEECH_SAMPLE_RATE,
  downmixToMono,
  downsampleToSpeechRate,
  fromConverterRate,
  resample,
  toConverterRate,
} from './engine/resample';

export { FFT, hannWindow } from './engine/fft';
export {
  SPEC_BINS,
  SPEC_HOP,
  SPEC_N_FFT,
  spectrogram,
  spectrogramFrames,
  type Spectrogram,
} from './engine/stft';

export {
  TRANSCRIPT_FORMATS,
  formatTranscript,
  toPlainText,
  toSrt,
  toVtt,
  wordCount,
  type Transcript,
  type TranscriptFormat,
  type TranscriptSegment,
} from './engine/transcript';
