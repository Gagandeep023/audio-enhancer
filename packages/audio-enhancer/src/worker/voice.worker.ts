/// <reference lib="webworker" />
import { KokoroTTS } from 'kokoro-js';
import * as ort from 'onnxruntime-web';
import { SAMPLE_RATE } from '../engine/constants';
import { downmixToMono, resample, CONVERTER_SAMPLE_RATE } from '../engine/resample';
import { spectrogram } from '../engine/stft';
import {
  TTS_MODEL_ID,
  type VoiceBackend,
  type VoiceModelUrls,
  type VoiceRequest,
  type VoiceResponse,
  type VoiceStage,
} from './voice-protocol';

/**
 * Speech synthesis and voice conversion.
 *
 * Both halves share one onnxruntime instance: kokoro-js reaches it through
 * transformers.js and the converter imports it directly, and the bundler
 * dedupes them to the same module. Two copies would mean two wasm heaps and
 * two WebGPU device requests for no benefit.
 */

const post = (m: VoiceResponse, transfer: Transferable[] = []) => self.postMessage(m, transfer);

function progress(id: number, stage: VoiceStage) {
  let last = 0;
  return (fraction: number | null, detail?: string) => {
    const now = performance.now();
    if (fraction !== null && fraction < 1 && now - last < 80) return;
    last = now;
    post({ type: 'progress', id, stage, fraction, detail });
  };
}

/**
 * Point onnxruntime at the same CDN build transformers.js already uses.
 *
 * Without this it resolves its wasm to whatever the bundler emitted next to
 * the worker, and those copies are 78 MB that would have to be deployed and
 * kept in step. Worse, if they are ever absent the SPA fallback answers with
 * index.html and onnxruntime fails with "expected magic word 00 61 73 6d,
 * found 3c 21 64 6f" — which is '<!do', the start of an HTML document.
 *
 * The version is pinned to the one transformers.js depends on so both halves
 * share a single runtime instead of loading two.
 */
ort.env.wasm.wasmPaths =
  'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/';

/**
 * WebGPU where it exists. On the converter the gap is about thirty-fold:
 * 0.31x realtime on wasm against 10.3x on WebGPU, measured in Chrome.
 */
async function pickBackend(): Promise<VoiceBackend> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return 'wasm';
  try {
    return (await gpu.requestAdapter()) ? 'webgpu' : 'wasm';
  } catch {
    return 'wasm';
  }
}

let tts: Awaited<ReturnType<typeof KokoroTTS.from_pretrained>> | null = null;
let extractor: ort.InferenceSession | null = null;
let converter: ort.InferenceSession | null = null;
let backend: VoiceBackend | null = null;

async function ensureTts(id: number) {
  if (tts) return tts;
  const report = progress(id, 'tts-model');
  report(null, 'downloading the speech model');
  tts = await KokoroTTS.from_pretrained(TTS_MODEL_ID, {
    dtype: 'q8',
    // Deliberately NOT WebGPU, unlike the converter below.
    //
    // Kokoro's int8 weights on the WebGPU backend produce audio that is
    // the right length and the right spectral shape but says nothing:
    // transcribing it back gave 228 words with 16 distinct ones, a loop of
    // "so, so, so". The identical model and text on wasm transcribes
    // correctly. It is fast enough here either way — synthesis is a small
    // fraction of what the converter costs — so this trades nothing.
    device: 'wasm',
    progress_callback: (e: { status: string; loaded?: number; total?: number }) => {
      if (e.status === 'progress' && e.total) report(Math.min(1, (e.loaded ?? 0) / e.total));
    },
  });
  report(1, 'speech model ready');
  return tts;
}

async function ensureConverter(id: number, models: VoiceModelUrls) {
  if (extractor && converter && backend) return { extractor, converter, backend };
  const report = progress(id, 'voice-model');
  backend = await pickBackend();
  report(null, `loading the voice model (${backend})`);
  const options: ort.InferenceSession.SessionOptions = { executionProviders: [backend] };
  // Sequential: the converter is 128 MB and loading both at once on a
  // throttled connection just makes each slower.
  extractor = await ort.InferenceSession.create(models.extractor, options);
  converter = await ort.InferenceSession.create(models.converter, options);
  report(1, 'voice model ready');
  return { extractor, converter, backend };
}

/** Audio at any rate to the 22050 Hz magnitude spectrogram the models want. */
function toSpec(channels: Float32Array[], sampleRate: number) {
  const mono = downmixToMono(channels);
  const at22k = sampleRate === CONVERTER_SAMPLE_RATE
    ? mono
    : resample(mono, sampleRate, CONVERTER_SAMPLE_RATE);
  return spectrogram(at22k);
}

const toTensor = (spec: ReturnType<typeof toSpec>) =>
  new ort.Tensor('float32', spec.data, [1, spec.bins, spec.frames]);

self.onmessage = async (event: MessageEvent<VoiceRequest>) => {
  const request = event.data;
  try {
    switch (request.type) {
      case 'loadTts': {
        const engine = await ensureTts(request.id);
        const voices = Object.entries(engine.voices ?? {}).map(([id, meta]) => ({
          id,
          label: (meta as { name?: string }).name ?? id,
        }));
        post({ type: 'ttsReady', id: request.id, voices });
        break;
      }

      case 'analyseSample': {
        const { extractor: ex, backend: used } = await ensureConverter(request.id, request.models);
        const report = progress(request.id, 'analysing');
        report(null, 'listening to the sample');
        const spec = toSpec(request.channels, request.sampleRate);
        if (spec.frames === 0) {
          throw new Error('That sample is too short. Around five seconds of speech works best.');
        }
        const result = await ex.run({ spec: toTensor(spec) });
        const tone = Float32Array.from(result.tone.data as Float32Array);
        report(1);
        post(
          {
            type: 'analysed',
            id: request.id,
            tone,
            seconds: (spec.frames * 256) / CONVERTER_SAMPLE_RATE,
            backend: used,
          },
          [tone.buffer],
        );
        break;
      }

      case 'speak': {
        const engine = await ensureTts(request.id);
        const speaking = progress(request.id, 'speaking');
        speaking(null, 'synthesising');
        // kokoro types `voice` as a union of its 28 known ids; the id
        // arriving over postMessage is a plain string that came from that
        // same list, so this narrows rather than widens.
        const voice = request.voice as Parameters<typeof engine.generate>[1] extends
          { voice?: infer V } ? V : never;
        const spoken = await engine.generate(request.text, { voice });
        const raw = Float32Array.from(spoken.audio as Float32Array);
        const ttsRate: number = spoken.sampling_rate;
        speaking(1);

        let audio = raw;
        let rate = ttsRate;
        let used: VoiceBackend | null = null;

        if (request.tone) {
          const { extractor: ex, converter: cv, backend: b } =
            await ensureConverter(request.id, request.models);
          used = b;
          const report = progress(request.id, 'converting');
          report(null, `matching the voice (${b})`);

          const spec = toSpec([raw], ttsRate);
          // The synthetic voice's own tone colour is the source; without it
          // the converter has nothing to move away from.
          const srcTone = (await ex.run({ spec: toTensor(spec) })).tone;
          const dstData = Float32Array.from(request.tone);

          // `amount` interpolates between the synthetic voice and the
          // sampled one, so the control is continuous rather than a switch.
          const mix = Math.max(0, Math.min(1, request.amount));
          const src = srcTone.data as Float32Array;
          const blended = new Float32Array(dstData.length);
          for (let i = 0; i < blended.length; i++) {
            blended[i] = src[i] + (dstData[i] - src[i]) * mix;
          }

          const out = await cv.run({
            spec: toTensor(spec),
            spec_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(spec.frames)]), [1]),
            src_tone: new ort.Tensor('float32', src, [1, 256, 1]),
            dst_tone: new ort.Tensor('float32', blended, [1, 256, 1]),
            tau: new ort.Tensor('float32', Float32Array.from([0.3]), [1]),
          });
          audio = Float32Array.from(out.audio.data as Float32Array);
          rate = CONVERTER_SAMPLE_RATE;
          report(1);
        }

        // Hand back at the pipeline's rate so the result can go straight
        // into the existing loudness and limiter chain.
        const final = rate === SAMPLE_RATE ? audio : resample(audio, rate, SAMPLE_RATE);
        post(
          {
            type: 'spoke',
            id: request.id,
            result: {
              audio: final,
              sampleRate: SAMPLE_RATE,
              seconds: final.length / SAMPLE_RATE,
              backend: used,
            },
          },
          [final.buffer],
        );
        break;
      }

      case 'release': {
        await extractor?.release?.();
        await converter?.release?.();
        extractor = null;
        converter = null;
        tts = null;
        backend = null;
        post({ type: 'released', id: request.id });
        break;
      }
    }
  } catch (error) {
    post({
      type: 'error',
      id: request.id,
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
