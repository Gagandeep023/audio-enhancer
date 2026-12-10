/** Where the self-hosted tone-conversion graphs live. */
export interface VoiceModelUrls {
  extractor: string;
  converter: string;
}

export const DEFAULT_VOICE_MODELS: VoiceModelUrls = {
  extractor: '/models/tone-extractor.onnx',
  converter: '/models/tone-converter.onnx',
};

/** Kokoro checkpoint used as the source voice. */
export const TTS_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

/**
 * Which backend actually ran. Worth surfacing: the two differ by a factor
 * of about thirty on the converter, which is the difference between six
 * seconds and three minutes for a one-minute clip.
 */
export type VoiceBackend = 'webgpu' | 'wasm';

export type VoiceStage = 'tts-model' | 'speaking' | 'voice-model' | 'analysing' | 'converting';

export interface SpokenAudio {
  audio: Float32Array;
  sampleRate: number;
  seconds: number;
  /**
   * Which backend ran the conversion, or null when there was nothing to
   * convert. Reporting "wasm" for a plain synthesis says something true of
   * nothing that happened.
   */
  backend: VoiceBackend | null;
}

export type VoiceRequest =
  | { type: 'loadTts'; id: number }
  /** A recording of the voice to imitate; any rate, mono or not. */
  | {
      type: 'analyseSample';
      id: number;
      channels: Float32Array[];
      sampleRate: number;
      models: VoiceModelUrls;
    }
  | {
      type: 'speak';
      id: number;
      text: string;
      voice: string;
      /** 256-dim tone colour from analyseSample, or null to skip conversion. */
      tone: Float32Array | null;
      /** 0..1, how far toward the sampled voice to go. */
      amount: number;
      models: VoiceModelUrls;
    }
  | { type: 'release'; id: number };

export type VoiceResponse =
  | { type: 'progress'; id: number; stage: VoiceStage; fraction: number | null; detail?: string }
  | { type: 'ttsReady'; id: number; voices: Array<{ id: string; label: string }> }
  | { type: 'analysed'; id: number; tone: Float32Array; seconds: number; backend: VoiceBackend }
  | { type: 'spoke'; id: number; result: SpokenAudio }
  | { type: 'released'; id: number }
  | { type: 'error'; id: number; message: string };
