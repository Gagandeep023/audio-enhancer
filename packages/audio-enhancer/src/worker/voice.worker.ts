/// <reference lib="webworker" />
import { KokoroTTS } from 'kokoro-js';
import { SAMPLE_RATE } from '../engine/constants';
import { resample } from '../engine/resample';
import {
  TTS_MODEL_ID,
  type VoiceRequest,
  type VoiceResponse,
  type VoiceStage,
} from './voice-protocol';

/** Speech synthesis, off the main thread. */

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

let tts: Awaited<ReturnType<typeof KokoroTTS.from_pretrained>> | null = null;

async function ensureTts(id: number) {
  if (tts) return tts;
  const report = progress(id, 'tts-model');
  report(null, 'downloading the speech model');
  tts = await KokoroTTS.from_pretrained(TTS_MODEL_ID, {
    dtype: 'q8',
    /**
     * wasm, not WebGPU, and this is not a performance choice.
     *
     * Kokoro's int8 weights on the WebGPU backend produce audio that is the
     * right length, loudness and spectral shape but says nothing: it
     * transcribes back as a loop of "so, so, so", 554% word error against
     * the input. The same model and text on wasm comes back at 20%.
     */
    device: 'wasm',
    progress_callback: (e: { status: string; loaded?: number; total?: number }) => {
      if (e.status === 'progress' && e.total) report(Math.min(1, (e.loaded ?? 0) / e.total));
    },
  });
  report(1, 'speech model ready');
  return tts;
}

self.onmessage = async (event: MessageEvent<VoiceRequest>) => {
  const request = event.data;
  try {
    switch (request.type) {
      case 'loadTts': {
        const engine = await ensureTts(request.id);
        post({
          type: 'ttsReady',
          id: request.id,
          voices: Object.entries(engine.voices ?? {}).map(([id, meta]) => ({
            id,
            label: (meta as { name?: string }).name ?? id,
          })),
        });
        break;
      }

      case 'speak': {
        const engine = await ensureTts(request.id);
        const report = progress(request.id, 'speaking');
        report(null, 'synthesising');
        const voice = request.voice as Parameters<typeof engine.generate>[1] extends
          { voice?: infer V } ? V : never;
        const spoken = await engine.generate(request.text, { voice });
        const raw = Float32Array.from(spoken.audio as Float32Array);
        const ttsRate: number = spoken.sampling_rate;

        // Handed back at the pipeline's rate so it can feed the existing
        // loudness and limiter chain without another conversion.
        const final = ttsRate === SAMPLE_RATE ? raw : resample(raw, ttsRate, SAMPLE_RATE);
        report(1);
        post(
          {
            type: 'spoke',
            id: request.id,
            result: { audio: final, sampleRate: SAMPLE_RATE, seconds: final.length / SAMPLE_RATE },
          },
          [final.buffer],
        );
        break;
      }

      case 'release': {
        tts = null;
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
