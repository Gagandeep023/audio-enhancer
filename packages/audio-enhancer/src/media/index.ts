/**
 * Browser media plumbing: getting audio out of a file and back into one.
 *
 * Requires Web Audio, and the ffmpeg paths require a document, so this
 * entry is browser-only. The processing core at the package root is not.
 */

export {
  decodeAudioData,
  downmixToMono,
  limitToStereo,
  type DecodedAudio,
} from './decode';

export {
  FFMPEG_DOWNLOAD_BYTES,
  configureFfmpeg,
  encodeAac,
  extractAudio,
  isFfmpegLoaded,
  loadFfmpeg,
  releaseFfmpegHooks,
  replaceVideoAudio,
  unloadFfmpeg,
  type FfmpegCoreLocation,
  type FfmpegHooks,
} from './ffmpeg';

export {
  ACCEPTED_EXTENSIONS,
  ACCEPT_ATTRIBUTE,
  AUDIO_EXTENSIONS,
  EXPORT_FORMATS,
  VIDEO_EXTENSIONS,
  baseNameOf,
  classify,
  extensionOf,
  formatBytes,
  formatById,
  formatDuration,
  formatsFor,
  isRecognized,
  type ExportFormat,
  type MediaKind,
} from './formats';

export {
  MicRecorder,
  isRecordingSupported,
  recordingExtension,
  type RecorderHooks,
} from './recorder';
