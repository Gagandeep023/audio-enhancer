import { FFmpeg } from '@ffmpeg/ffmpeg';
import { SAMPLE_RATE } from '../engine/constants';
import { decodeWav, encodeWav } from '../engine/wav';

/**
 * ffmpeg.wasm, loaded only when it is genuinely needed: extracting audio
 * from a video, putting it back, or encoding AAC. The core is a 32 MB
 * download, so an audio-only session never pays for it.
 *
 * Everything is served from our own origin (see scripts/copy-ffmpeg.mjs)
 * rather than a CDN, which keeps the tool working offline and keeps file
 * contents off third-party infrastructure.
 */

/**
 * Where the ffmpeg core is served from. An application can put these
 * anywhere, so they are configurable rather than baked in; the defaults
 * match what scripts/copy-ffmpeg.mjs produces.
 */
export interface FfmpegCoreLocation {
  coreURL: string;
  wasmURL: string;
}

let coreLocation: FfmpegCoreLocation = {
  coreURL: '/ffmpeg/ffmpeg-core.js',
  wasmURL: '/ffmpeg/ffmpeg-core.wasm',
};

/**
 * Points the loader at your copy of the ffmpeg core. Call before anything
 * touches video; it has no effect once the core is already loaded.
 *
 * The core must be the **ESM** build. @ffmpeg/ffmpeg spawns a module
 * worker, where importScripts does not exist, so it falls back to a dynamic
 * import() and needs a module with a default export. Pointing this at the
 * UMD build fails at load with an unhelpful error.
 */
export function configureFfmpeg(location: Partial<FfmpegCoreLocation>): void {
  coreLocation = { ...coreLocation, ...location };
}

/**
 * What the core actually costs over the wire: the 32 MB wasm is served
 * pre-compressed (see scripts/precompress.mjs + the nginx vhost), so this is
 * the gzipped figure rather than the on-disk one. Quoting 32 MB would
 * overstate it by three times.
 */
export const FFMPEG_DOWNLOAD_BYTES = 10_300_000;

export interface FfmpegHooks {
  onLog?: (line: string) => void;
  /** 0..1 for the current operation, as reported by ffmpeg itself. */
  onProgress?: (fraction: number) => void;
}

let instance: FFmpeg | null = null;
let loading: Promise<FFmpeg> | null = null;
const logListeners = new Set<(line: string) => void>();
const progressListeners = new Set<(fraction: number) => void>();

export function isFfmpegLoaded(): boolean {
  return instance !== null;
}

/**
 * Loads the core at most once, even if several callers race for it.
 *
 * The URLs must be absolute: they are resolved inside ffmpeg's own worker,
 * not in this document.
 */
export function loadFfmpeg(hooks: FfmpegHooks = {}): Promise<FFmpeg> {
  if (hooks.onLog) logListeners.add(hooks.onLog);
  if (hooks.onProgress) progressListeners.add(hooks.onProgress);

  if (instance) return Promise.resolve(instance);
  if (loading) return loading;

  loading = (async () => {
    const ffmpeg = new FFmpeg();
    ffmpeg.on('log', ({ message }) => {
      for (const listener of logListeners) listener(message);
    });
    ffmpeg.on('progress', ({ progress }) => {
      const clamped = progress < 0 ? 0 : progress > 1 ? 1 : progress;
      for (const listener of progressListeners) listener(clamped);
    });

    // Resolved to absolute URLs: these are consumed inside ffmpeg's own
    // worker, not in this document, so a relative path would resolve
    // against the wrong base.
    await ffmpeg.load({
      coreURL: new URL(coreLocation.coreURL, globalThis.location?.href).href,
      wasmURL: new URL(coreLocation.wasmURL, globalThis.location?.href).href,
    });

    instance = ffmpeg;
    return ffmpeg;
  })();

  loading.catch(() => {
    // Let a later attempt retry rather than caching the failure forever.
    loading = null;
  });

  return loading;
}

export function releaseFfmpegHooks(hooks: FfmpegHooks): void {
  if (hooks.onLog) logListeners.delete(hooks.onLog);
  if (hooks.onProgress) progressListeners.delete(hooks.onProgress);
}

/** Frees the wasm instance and its 32 MB of heap. */
export function unloadFfmpeg(): void {
  instance?.terminate();
  instance = null;
  loading = null;
}

async function withFiles<T>(
  ffmpeg: FFmpeg,
  files: Array<[string, Uint8Array]>,
  outputs: string[],
  run: () => Promise<T>,
): Promise<T> {
  for (const [name, data] of files) await ffmpeg.writeFile(name, data);
  try {
    return await run();
  } finally {
    // Virtual FS entries are held in wasm memory, so leaving them behind
    // between operations would accumulate the whole session's media.
    for (const [name] of files) await ffmpeg.deleteFile(name).catch(() => {});
    for (const name of outputs) await ffmpeg.deleteFile(name).catch(() => {});
  }
}

const asUint8 = (data: Uint8Array | string): Uint8Array =>
  typeof data === 'string' ? new TextEncoder().encode(data) : data;

/**
 * Pulls the audio track out of any container as 48 kHz PCM.
 *
 * Used for video, and as a fallback for audio the browser itself cannot
 * decode (wma, some flac, Safari and ogg).
 */
export async function extractAudio(
  file: File,
  hooks: FfmpegHooks = {},
): Promise<{ channels: Float32Array[]; sampleRate: number }> {
  const ffmpeg = await loadFfmpeg(hooks);
  const input = `in.${file.name.split('.').pop() ?? 'bin'}`;
  const output = 'extracted.wav';
  const data = new Uint8Array(await file.arrayBuffer());

  return withFiles(ffmpeg, [[input, data]], [output], async () => {
    const code = await ffmpeg.exec([
      '-i', input,
      '-vn',
      '-acodec', 'pcm_f32le',
      '-ar', String(SAMPLE_RATE),
      output,
    ]);
    if (code !== 0) {
      throw new Error('ffmpeg could not find a decodable audio track in that file.');
    }
    const wav = asUint8(await ffmpeg.readFile(output));
    const decoded = decodeWav(
      wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength) as ArrayBuffer,
    );
    if (decoded.sampleRate !== SAMPLE_RATE) {
      throw new Error(
        `ffmpeg returned ${decoded.sampleRate} Hz instead of ${SAMPLE_RATE} Hz`,
      );
    }
    return decoded;
  });
}

/**
 * Replaces a video's audio track with the cleaned version, copying the
 * video stream rather than re-encoding it: no quality loss, and it finishes
 * in seconds instead of minutes.
 */
export async function replaceVideoAudio(
  file: File,
  channels: readonly Float32Array[],
  sampleRate: number,
  hooks: FfmpegHooks = {},
): Promise<Blob> {
  const ffmpeg = await loadFfmpeg(hooks);
  const extension = file.name.split('.').pop()?.toLowerCase() ?? 'mp4';
  const input = `in.${extension}`;
  const audio = 'clean.wav';
  // mkv and avi cannot carry an mp4-style AAC track cleanly, so everything
  // lands in an mp4 container, which is what people want to upload anyway.
  const output = 'out.mp4';

  const videoData = new Uint8Array(await file.arrayBuffer());
  const wavData = new Uint8Array(encodeWav(channels, sampleRate, 24));

  return withFiles(
    ffmpeg,
    [[input, videoData], [audio, wavData]],
    [output],
    async () => {
      const code = await ffmpeg.exec([
        '-i', input,
        '-i', audio,
        '-map', '0:v:0',
        '-map', '1:a:0',
        '-c:v', 'copy',
        '-c:a', 'aac',
        '-b:a', '192k',
        // Needed so players can start before the whole file is downloaded.
        '-movflags', '+faststart',
        '-shortest',
        output,
      ]);
      if (code !== 0) {
        throw new Error(
          'ffmpeg could not rebuild the video. Its video codec may not be copyable into MP4.',
        );
      }
      const data = asUint8(await ffmpeg.readFile(output));
      return new Blob([data as BlobPart], { type: 'video/mp4' });
    },
  );
}

/** Encodes cleaned audio to AAC in an M4A container. */
export async function encodeAac(
  channels: readonly Float32Array[],
  sampleRate: number,
  bitrate = 192,
  hooks: FfmpegHooks = {},
): Promise<Blob> {
  const ffmpeg = await loadFfmpeg(hooks);
  const input = 'clean.wav';
  const output = 'out.m4a';
  const wavData = new Uint8Array(encodeWav(channels, sampleRate, 24));

  return withFiles(ffmpeg, [[input, wavData]], [output], async () => {
    const code = await ffmpeg.exec([
      '-i', input,
      '-c:a', 'aac',
      '-b:a', `${bitrate}k`,
      output,
    ]);
    if (code !== 0) throw new Error('ffmpeg could not encode AAC.');
    const data = asUint8(await ffmpeg.readFile(output));
    return new Blob([data as BlobPart], { type: 'audio/mp4' });
  });
}
