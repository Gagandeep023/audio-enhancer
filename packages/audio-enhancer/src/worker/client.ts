import type { AutotuneOptions } from '../engine/autotune';
import type { NoiseReport } from '../engine/noiseprofile';
import type { RenderOptions } from '../engine/types';
import type {
  EncodeFormatId,
  RenderStats,
  WorkerRequest,
  WorkerResponse,
  WorkerStage,
} from './protocol';

export interface AnalyzeResult {
  vad: Float32Array;
  frameSize: number;
  sampleRate: number;
  channelCount: number;
  frames: number;
  dryLufs: number | null;
  /** Low-end tilt, dB. See `lowEndTilt`. */
  tiltDb: number;
  /** What the steady background noise is. See `describeNoise`. */
  noise: NoiseReport | null;
}

export interface RenderOutput {
  channels: Float32Array[];
  stats: RenderStats;
}

export interface EncodeOutput {
  data: Uint8Array;
  mimeType: string;
  extension: string;
}

export type ProgressHandler = (fraction: number, stage: WorkerStage) => void;

/**
 * Omit applied across a union member by member. A plain Omit over a union
 * collapses it to the keys they share, which would erase the per-request
 * payloads.
 */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

interface Pending {
  resolve: (value: never) => void;
  reject: (error: Error) => void;
  onProgress?: ProgressHandler;
}

/**
 * Promise wrapper around the denoise worker.
 *
 * Requests are matched to replies by id rather than assuming order, because
 * a long render and a quick encode can be in flight at the same time.
 */
export interface DenoiseClientOptions {
  /**
   * Where the worker script lives. The default resolves to the copy shipped
   * inside this package, which Vite, webpack 5 and Parcel all follow. Pass
   * an explicit URL (or a ready-made Worker) for bundlers that cannot trace
   * `new URL(..., import.meta.url)` into a dependency.
   */
  workerUrl?: URL | string;
  /** Use an already-constructed worker instead, for tests or odd setups. */
  worker?: Worker;
}

export class DenoiseClient {
  private readonly worker: Worker;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private disposed = false;

  constructor(options: DenoiseClientOptions = {}) {
    if (options.worker) {
      this.worker = options.worker;
    } else if (options.workerUrl) {
      this.worker = new Worker(options.workerUrl, { type: 'module' });
    } else {
      // Written out literally, and it has to stay that way. Bundlers detect
      // workers by pattern-matching `new Worker(new URL('...',
      // import.meta.url))` on sight. Folding the override into this
      // expression (`new Worker(options.workerUrl ?? new URL(...))`) defeats
      // that: Vite stops recognising it as a worker and inlines the whole
      // thing, rnnoise's 1.9 MB included, into the entry chunk as a base64
      // data URL. The duplication above is the price of staying detectable.
      this.worker = new Worker(new URL('./denoise.worker.js', import.meta.url), {
        type: 'module',
      });
    }
    this.worker.onmessage = (event: MessageEvent<WorkerResponse>) =>
      this.handle(event.data);
    this.worker.onerror = (event) => this.failAll(
      new Error(event.message || 'The audio worker crashed.'),
    );
  }

  private handle(message: WorkerResponse): void {
    const entry = this.pending.get(message.id);
    if (!entry) return;

    if (message.type === 'progress') {
      entry.onProgress?.(message.fraction, message.stage);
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
    request: DistributiveOmit<WorkerRequest, 'id'>,
    transfer: Transferable[],
    onProgress?: ProgressHandler,
  ): Promise<T> {
    if (this.disposed) {
      return Promise.reject(new Error('The audio worker has been shut down.'));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (value: never) => void,
        reject,
        onProgress,
      });
      this.worker.postMessage({ ...request, id } as WorkerRequest, transfer);
    });
  }

  /**
   * Runs the neural net once. Ownership of `channels` moves to the worker,
   * so the caller must not touch them afterwards: transferring avoids a
   * second full copy of what can be hundreds of megabytes.
   */
  async analyze(
    channels: Float32Array[],
    sampleRate: number,
    onProgress?: ProgressHandler,
  ): Promise<AnalyzeResult> {
    const response = await this.send<Extract<WorkerResponse, { type: 'analyzed' }>>(
      { type: 'analyze', channels, sampleRate },
      channels.map((channel) => channel.buffer),
      onProgress,
    );
    return {
      vad: response.vad,
      frameSize: response.frameSize,
      sampleRate: response.sampleRate,
      channelCount: response.channelCount,
      frames: response.frames,
      dryLufs: response.dryLufs,
      tiltDb: response.tiltDb,
      noise: response.noise,
    };
  }

  async render(
    options: RenderOptions,
    onProgress?: ProgressHandler,
  ): Promise<RenderOutput> {
    const response = await this.send<Extract<WorkerResponse, { type: 'rendered' }>>(
      { type: 'render', options },
      [],
      onProgress,
    );
    return { channels: response.channels, stats: response.stats };
  }

  async encode(
    options: RenderOptions,
    format: EncodeFormatId,
    onProgress?: ProgressHandler,
  ): Promise<EncodeOutput> {
    const response = await this.send<Extract<WorkerResponse, { type: 'encoded' }>>(
      { type: 'encode', options, format },
      [],
      onProgress,
    );
    return {
      data: response.data,
      mimeType: response.mimeType,
      extension: response.extension,
    };
  }

  /**
   * Renders and retunes in one trip. Separate from `render` because PSOLA
   * is orders of magnitude slower than the mixing chain and must not be on
   * the live-update path.
   */
  async autotune(
    options: RenderOptions,
    autotuneOptions: AutotuneOptions,
    onProgress?: ProgressHandler,
  ): Promise<RenderOutput & { voicedFraction: number; meanCorrectionCents: number }> {
    const response = await this.send<Extract<WorkerResponse, { type: 'autotuned' }>>(
      { type: 'autotune', options, autotune: autotuneOptions },
      [],
      onProgress,
    );
    return {
      channels: response.channels,
      stats: response.stats,
      voicedFraction: response.voicedFraction,
      meanCorrectionCents: response.meanCorrectionCents,
    };
  }

  async release(): Promise<void> {
    await this.send<Extract<WorkerResponse, { type: 'released' }>>(
      { type: 'release' },
      [],
    );
  }

  dispose(): void {
    this.disposed = true;
    this.failAll(new Error('The audio worker has been shut down.'));
    this.worker.terminate();
  }
}
