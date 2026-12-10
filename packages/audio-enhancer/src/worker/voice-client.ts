import type {
  SpokenAudio,
  VoiceRequest,
  VoiceResponse,
  VoiceStage,
} from './voice-protocol';

export type VoiceProgress = (
  fraction: number | null,
  stage: VoiceStage,
  detail?: string,
) => void;

export interface VoiceClientOptions {
  workerUrl?: URL | string;
  worker?: Worker;
}

interface Pending {
  resolve: (value: never) => void;
  reject: (error: Error) => void;
  onProgress?: VoiceProgress;
}

/** Promise wrapper around the speech and voice-conversion worker. */
export class VoiceClient {
  private readonly worker: Worker;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private disposed = false;

  constructor(options: VoiceClientOptions = {}) {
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

  /** Speaks `text` in one of the model's own voices. */
  async speak(
    text: string,
    voice: string,
    onProgress?: VoiceProgress,
  ): Promise<SpokenAudio> {
    const r = await this.send<Extract<VoiceResponse, { type: 'spoke' }>>(
      { type: 'speak', text, voice },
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
