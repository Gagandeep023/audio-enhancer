import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    denoise: 'src/denoise.ts',
    encode: 'src/encode.ts',
    autotune: 'src/autotune.ts',
    voice: 'src/voice.ts',
    transcribe: 'src/transcribe.ts',
    media: 'src/media/index.ts',
    worker: 'src/worker/index.ts',
    audio: 'src/audio/index.ts',
    // Emitted as its own entry so DenoiseClient's default
    // `new URL('./denoise.worker.js', import.meta.url)` resolves to a real
    // file sitting next to the client in dist/.
    'denoise.worker': 'src/worker/denoise.worker.ts',
    'transcribe.worker': 'src/worker/transcribe.worker.ts',
    'voice.worker': 'src/worker/voice.worker.ts',
  },
  format: ['esm', 'cjs'],
  // Declarations come from this package's own tsc instead of tsup's
  // rollup-plugin-dts. The app pins TypeScript 7, which hoists to the root
  // and whose compiler API that plugin cannot drive; emitting types
  // separately keeps the two toolchains from having to agree.
  dts: false,
  sourcemap: true,
  clean: true,
  minify: false,
  // Left external so a consumer gets one copy, and so the 1.9 MB rnnoise
  // module is not inlined into every entry that transitively touches it.
  external: [
    '@ffmpeg/ffmpeg',
    '@ffmpeg/util',
    '@breezystack/lamejs',
    '@jitsi/rnnoise-wasm',
    '@huggingface/transformers',
    'kokoro-js',
    'onnxruntime-web',
  ],
});
