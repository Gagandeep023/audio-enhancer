import { SAMPLE_RATE } from '../engine/constants';

export interface DecodedAudio {
  channels: Float32Array[];
  sampleRate: number;
  duration: number;
}

type OfflineContextConstructor = new (
  channels: number,
  length: number,
  sampleRate: number,
) => OfflineAudioContext;

function offlineContextConstructor(): OfflineContextConstructor {
  const scope = globalThis as unknown as {
    OfflineAudioContext?: OfflineContextConstructor;
    webkitOfflineAudioContext?: OfflineContextConstructor;
  };
  const ctor = scope.OfflineAudioContext ?? scope.webkitOfflineAudioContext;
  if (!ctor) throw new Error('This browser has no Web Audio support.');
  return ctor;
}

/**
 * Decodes compressed audio straight to 48 kHz.
 *
 * decodeAudioData resamples to its context's rate, so creating the context
 * at 48 kHz gets the decode and the resample in one step, using the
 * browser's own resampler rather than a hand-rolled one. 48 kHz is not a
 * preference here: it is the only rate rnnoise accepts.
 */
export async function decodeAudioData(data: ArrayBuffer): Promise<DecodedAudio> {
  const OfflineCtx = offlineContextConstructor();
  const context = new OfflineCtx(1, 1, SAMPLE_RATE);

  // decodeAudioData detaches the buffer it is handed, so pass it a copy and
  // leave the caller's data intact for a possible ffmpeg fallback.
  const copy = data.slice(0);

  const buffer = await new Promise<AudioBuffer>((resolve, reject) => {
    const result = context.decodeAudioData(
      copy,
      (decoded) => resolve(decoded),
      (error: DOMException | null) =>
        reject(error ?? new Error('decodeAudioData failed')),
    );
    // Modern browsers also return a promise; older Safari returns undefined
    // and only honours the callbacks. Resolving on whichever arrives first is
    // safe, but a bare Promise.resolve(undefined) would settle immediately
    // with no audio, so the result has to be checked for thenability.
    if (typeof (result as Promise<AudioBuffer> | undefined)?.then === 'function') {
      (result as Promise<AudioBuffer>).then(resolve, reject);
    }
  });

  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) =>
    // getChannelData hands back a live view into the AudioBuffer, so copy it
    // before the buffer goes out of scope and the worker takes ownership.
    Float32Array.from(buffer.getChannelData(c)),
  );

  if (channels.length === 0 || channels[0].length === 0) {
    throw new Error('That file decoded to no audio at all.');
  }

  return {
    channels,
    sampleRate: buffer.sampleRate,
    duration: buffer.duration,
  };
}

/**
 * Mixes down to at most two channels. Anything wider costs memory for no
 * benefit here: rnnoise is mono and runs per channel, so a 5.1 file would
 * pay six passes to produce something every export format then downmixes
 * anyway.
 */
export function limitToStereo(channels: Float32Array[]): Float32Array[] {
  if (channels.length <= 2) return channels;
  const frames = channels[0].length;
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  const half = Math.ceil(channels.length / 2);

  for (let c = 0; c < channels.length; c++) {
    const target = c < half ? left : right;
    const divisor = c < half ? half : channels.length - half;
    const source = channels[c];
    for (let i = 0; i < frames; i++) target[i] += source[i] / divisor;
  }
  return [left, right];
}

/** Averages a stereo pair into one channel, halving every later allocation. */
export function downmixToMono(channels: Float32Array[]): Float32Array[] {
  if (channels.length <= 1) return channels;
  const frames = channels[0].length;
  const mono = new Float32Array(frames);
  for (const source of channels) {
    for (let i = 0; i < frames; i++) mono[i] += source[i] / channels.length;
  }
  return [mono];
}
