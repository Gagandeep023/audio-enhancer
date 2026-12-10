import type {
  SpokenAudio,
  VoiceBackend,
  VoiceModelUrls,
  VoiceRequest,
  VoiceResponse,
  VoiceStage,
} from './voice-protocol';
import { DEFAULT_VOICE_MODELS } from './voice-protocol';

export type VoiceProgress = (
  fraction: number | null,
  stage: VoiceStage,
  detail?: string,
) => void;

export interface VoiceClientOptions {
  workerUrl?: URL | string;
  worker?: Worker;
  models?: VoiceModelUrls;
}

interface Pending {
  resolve: (value: never) => void;
  reject: (error: Error) => void;
  onProgress?: VoiceProgress;
}

/** Promise wrapper around the speech and voice-conversion worker. */
export class VoiceClient {
  private readonly worker: Worker;
  private readonly models: VoiceModelUrls;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private disposed = false;

  constructor(options: VoiceClientOptions = {}) {
    this.models = options.models ?? DEFAULT_VOICE_MODELS;
    if (options.worker) {
      this.worker = options.worker;
    } else if (options.workerUrl) {
      this.worker = new Worker(options.workerUrl, { type: 'module' });
    } else {
      // Literal form, so bundlers still recognise this as a worker. See the
      // longer note in DenoiseClient.
      this.worker = new Worker(new URL('./voice.worker.js', import.meta.url), {
        type: 'module',
      });
    }
    this.worker.onmessage = (e: MessageEvent<VoiceResponse>) => this.handle(e.data);
    this.worker.onerror = (e) =>
      this.failAll(new Error(e.message || 'The voice worker crashed.'));
  }

  private handle(message: VoiceResponse): void {
    const entry = this.pending.get(message.id);
    if (!entry) return;
    if (message.type === 'progress') {
      entry.onProgress?.(message.fraction, message.stage, message.detail);
      return;
    }
    this.pending.delete(message.id);
    if (message.type === 'error') entry.reject(new Error(message.message));
    else entry.resolve(message as never);
  }

  private failAll(error: Error): void {
    for (const entry of this.pending.values()) entry.reject(error);
    this.pending.clear();
  }

  private send<T>(
    request: Record<string, unknown> & { type: VoiceRequest['type'] },
    transfer: Transferable[],
    onProgress?: VoiceProgress,
  ): Promise<T> {
    if (this.disposed) return Promise.reject(new Error('The voice worker has been shut down.'));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: never) => void, reject, onProgress });
      this.worker.postMessage({ ...request, id } as VoiceRequest, transfer);
    });
  }

  /** Downloads the speech model and reports the voices it offers. */
  async loadVoices(
    onProgress?: VoiceProgress,
  ): Promise<Array<{ id: string; label: string }>> {
    const r = await this.send<Extract<VoiceResponse, { type: 'ttsReady' }>>(
      { type: 'loadTts' },
      [],
      onProgress,
    );
    return r.voices;
  }

  /**
   * Reads a tone colour out of a recording. Ownership of `channels` moves
   * to the worker.
   */
  async analyseSample(
    channels: Float32Array[],
    sampleRate: number,
    onProgress?: VoiceProgress,
  ): Promise<{ tone: Float32Array; seconds: number; backend: VoiceBackend }> {
    const r = await this.send<Extract<VoiceResponse, { type: 'analysed' }>>(
      { type: 'analyseSample', channels, sampleRate, models: this.models },
      channels.map((c) => c.buffer),
      onProgress,
    );
    return { tone: r.tone, seconds: r.seconds, backend: r.backend };
  }

  /** Speaks `text`, optionally pulled toward a sampled voice. */
  async speak(
    text: string,
    voice: string,
    tone: Float32Array | null,
    amount: number,
    onProgress?: VoiceProgress,
  ): Promise<SpokenAudio> {
    const r = await this.send<Extract<VoiceResponse, { type: 'spoke' }>>(
      { type: 'speak', text, voice, tone, amount, models: this.models },
      [],
      onProgress,
    );
    return r.result;
  }

  async release(): Promise<void> {
    await this.send<Extract<VoiceResponse, { type: 'released' }>>({ type: 'release' }, []);
  }

  dispose(): void {
    this.disposed = true;
    this.failAll(new Error('The voice worker has been shut down.'));
    this.worker.terminate();
  }
}

/**
 * Whether this browser can run the converter at a usable speed.
 *
 * Measured in Chrome on an 8.5 s clip: 821 ms on WebGPU against 27 s on
 * wasm. The output is byte-identical either way, so this is purely about
 * whether anyone would be willing to wait.
 */
export async function hasWebGpu(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    return Boolean(await gpu.requestAdapter());
  } catch {
    return false;
  }
}
