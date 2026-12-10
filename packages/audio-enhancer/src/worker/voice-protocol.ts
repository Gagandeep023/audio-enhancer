/** Kokoro checkpoint that does the speaking. */
export const TTS_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

export type VoiceStage = 'tts-model' | 'speaking';

export interface SpokenAudio {
  audio: Float32Array;
  sampleRate: number;
  seconds: number;
}

export type VoiceRequest =
  | { type: 'loadTts'; id: number }
  | { type: 'speak'; id: number; text: string; voice: string }
  | { type: 'release'; id: number };

export type VoiceResponse =
  | { type: 'progress'; id: number; stage: VoiceStage; fraction: number | null; detail?: string }
  | { type: 'ttsReady'; id: number; voices: Array<{ id: string; label: string }> }
  | { type: 'spoke'; id: number; result: SpokenAudio }
  | { type: 'released'; id: number }
  | { type: 'error'; id: number; message: string };
