/**
 * Speech synthesis.
 *
 * Its own entry because it pulls in a text-to-speech model; nothing that
 * merely cleans up audio should carry one.
 */

export {
  VoiceClient,
  type VoiceClientOptions,
  type VoiceProgress,
} from './worker/voice-client';

export {
  TTS_MODEL_ID,
  type SpokenAudio,
  type VoiceStage,
} from './worker/voice-protocol';
