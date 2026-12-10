/**
 * Speech recognition.
 *
 * Split from the package root for the same reason as `./denoise` and
 * `./encode`: the transformers.js runtime is large and has side effects on
 * import, so nothing that does not transcribe should carry it.
 *
 * Audio must be 16 kHz mono — use `downsampleToSpeechRate` from the root
 * entry, which also handles the anti-aliasing that naive decimation skips.
 */

export {
  TranscribeClient,
  type TranscribeClientOptions,
  type TranscribeProgress,
} from './worker/transcribe-client';

export {
  WHISPER_MODELS,
  type TranscribeOptions,
  type TranscribeStage,
  type WhisperModelName,
} from './worker/transcribe-protocol';
