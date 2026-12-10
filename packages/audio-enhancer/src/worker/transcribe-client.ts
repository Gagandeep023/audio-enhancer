import type { Transcript } from '../engine/transcript';
import type {
  TranscribeOptions,
  TranscribeRequest,
  TranscribeResponse,
  TranscribeStage,
  WhisperModelName,
} from './transcribe-protocol';

export type TranscribeProgress = (
  fraction: number | null,
  stage: TranscribeStage,
  detail?: string,
) => void;

export interface TranscribeClientOptions {
  workerUrl?: URL | string;
  worker?: Worker;
}

interface Pending {
  resolve: (value: never) => void;
  reject: (error: Error) => void;
  onProgress?: TranscribeProgress;
}

/** Promise wrapper around the speech-recognition worker. */
export class TranscribeClient {
  private readonly worker: Worker;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private disposed = false;

  constructor(options: TranscribeClientOptions = {}) {
    if (options.worker) {
      this.worker = options.worker;
    } else if (options.workerUrl) {
      this.worker = new Worker(options.workerUrl, { type: 'module' });
    } else {
      // Literal form on purpose — see the note in DenoiseClient. Folding the
      // override into this expression stops bundlers recognising it as a
      // worker and inlines the whole model runtime into the entry chunk.
      this.worker = new Worker(new URL('./transcribe.worker.js', import.meta.url), {
        type: 'module',
      });
    }
    this.worker.onmessage = (event: MessageEvent<TranscribeResponse>) =>
      this.handle(event.data);
    this.worker.onerror = (event) =>
      this.failAll(new Error(event.message || 'The speech worker crashed.'));
  }

  private handle(message: TranscribeResponse): void {
    const entry = this.pending.get(message.id);
    if (!entry) return;

    if (message.type === 'progress') {
      entry.onProgress?.(message.fraction, message.stage, message.detail);
      return;
    }
    this.pending.delete(message.id);
    if (message.type === 'error') {
      entry.reject(new Error(message.message));
      return;
    }
    entry.resolve(message as never);
  }

  private failAll(error: Error): void {
    for (const entry of this.pending.values()) entry.reject(error);
    this.pending.clear();
  }

  private send<T>(
    request: { type: TranscribeRequest['type'] } & Record<string, unknown>,
    transfer: Transferable[],
    onProgress?: TranscribeProgress,
  ): Promise<T> {
    if (this.disposed) {
      return Promise.reject(new Error('The speech worker has been shut down.'));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (value: never) => void,
        reject,
        onProgress,
      });
      this.worker.postMessage({ ...request, id } as TranscribeRequest, transfer);
    });
  }

  /** Downloads and instantiates the model without transcribing anything. */
  async load(
    model: WhisperModelName,
    onProgress?: TranscribeProgress,
  ): Promise<{ device: string }> {
    const response = await this.send<Extract<TranscribeResponse, { type: 'loaded' }>>(
      { type: 'load', model },
      [],
      onProgress,
    );
    return { device: response.device };
  }

  /**
   * `audio` must be 16 kHz mono (see downsampleToSpeechRate) and ownership
   * of it moves to the worker.
   */
  async transcribe(
    audio: Float32Array,
    options: TranscribeOptions,
    onProgress?: TranscribeProgress,
  ): Promise<Transcript> {
    const response = await this.send<Extract<TranscribeResponse, { type: 'transcribed' }>>(
      { type: 'transcribe', audio, options },
      [audio.buffer],
      onProgress,
    );
    return response.transcript;
  }

  /** Frees the model's memory while keeping the worker alive. */
  async release(): Promise<void> {
    await this.send<Extract<TranscribeResponse, { type: 'released' }>>(
      { type: 'release' },
      [],
    );
  }

  dispose(): void {
    this.disposed = true;
    this.failAll(new Error('The speech worker has been shut down.'));
    this.worker.terminate();
  }
}
