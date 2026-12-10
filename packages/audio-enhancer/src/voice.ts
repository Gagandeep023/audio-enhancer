/**
 * Speech synthesis with optional voice matching.
 *
 * Its own entry because it pulls in both a text-to-speech model and an
 * onnxruntime session; nothing that merely cleans up audio should carry
 * either.
 */

export {
  VoiceClient,
  hasWebGpu,
  type VoiceClientOptions,
  type VoiceProgress,
} from './worker/voice-client';

export {
  DEFAULT_VOICE_MODELS,
  TTS_MODEL_ID,
  type SpokenAudio,
  type VoiceBackend,
  type VoiceModelUrls,
  type VoiceStage,
} from './worker/voice-protocol';
