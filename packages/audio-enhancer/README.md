# @gagandeep023/audio-enhancer

Remove background noise from speech, and lift a quiet or dull recording to a
real loudness target. RNNoise via WebAssembly, plus a proper ITU-R BS.1770-4
loudness meter, a compressor and a zero-latency limiter.

Runs in the browser **and in Node**, so the same code backs a web tool or a
batch CLI.

```bash
npm install @gagandeep023/audio-enhancer
```

## Quick start

```ts
import { render, DEFAULT_OPTIONS } from '@gagandeep023/audio-enhancer';
import { runRnnoise } from '@gagandeep023/audio-enhancer/denoise';

// channels: Float32Array[] of 48 kHz audio (the only rate RNNoise accepts)
const pass = runRnnoise(channels, 48_000, (f) => console.log(`${(f * 100) | 0}%`));

const result = render(channels, pass, DEFAULT_OPTIONS);
console.log(result.lufsBefore, '->', result.lufsAfter);   // e.g. -35.0 -> -16.0
console.log(result.noiseReductionDb);                      // e.g. 23.3
```

`runRnnoise` is the expensive part and runs **once per file**. Everything
after it is a cheap re-render of that cached result, which is what lets a UI
drag a strength slider without re-running the model:

```ts
for (const strength of [0, 0.5, 1]) {
  render(channels, pass, { ...DEFAULT_OPTIONS, strength });   // milliseconds
}
```

## Entry points

The root entry has **no third-party dependencies**. The two capabilities
backed by someone else's code sit behind their own subpaths, because both
libraries run side effects on import and so cannot be tree-shaken out once
referenced anywhere in a bundle. Gating them means code that only wants the
loudness meter never ships a neural net.

| Import | Contains | Cost |
|---|---|---|
| `@gagandeep023/audio-enhancer` | `render`, loudness meter, compressor, limiter, biquads, gain helpers, WAV reader/writer, presets, types | no deps |
| `.../denoise` | `runRnnoise`, `RnnoiseChannel`, `loadRnnoise` | +1.9 MB wasm |
| `.../encode` | `encodeMp3` | +260 KB (lamejs) |
| `.../media` | file decoding, ffmpeg.wasm, mic capture, format registry | browser only |
| `.../worker` | `DenoiseClient` — runs it all off the main thread | browser only |
| `.../audio` | `ABPlayer` (A/B comparison), waveform peak reduction | browser only |

## The processing chain

`render()` applies, in order:

1. **Blend** the denoised signal against the original (`strength`, 0 to 1).
2. **High-pass** away rumble and DC (`highPassHz`).
3. **Tone** — a presence bell near 3 kHz (`clarityDb`) and body near 220 Hz
   (`warmthDb`).
4. **Compressor** — lifts quiet passages toward loud ones (`compress`).
5. **Makeup gain** to a loudness or peak target (`levelMode`, `targetLufs`,
   `maxGainDb`).
6. **Limiter** — brick wall, no added latency (`limiter`).

The compressor runs *before* makeup gain deliberately; compressing after a
gain stage just undoes it. Presets (`PRESETS.voice`, `.loud`, `.broadcast`,
`.clean`, `.original`) are starting points, not a closed set.

## Why loudness, not peak

Peak normalization is the wrong tool for "make this quiet recording loud":
one stray click sets the peak and the voice stays buried. This package
implements BS.1770-4 properly — K-weighting, 400 ms blocks at 75% overlap,
and both the absolute (-70 LUFS) and relative (-10 LU) gates.

It is verified against the EBU Tech 3341 case 1 reference: a stereo 1 kHz
sine at -23 dBFS reads **-22.993 LUFS**, inside the spec's ±0.1 tolerance.

```ts
import { integratedLoudness } from '@gagandeep023/audio-enhancer';
integratedLoudness(channels, 48_000);   // LUFS, or null if below the gate
```

Returns `null` rather than a number when the clip is entirely below the
absolute gate — loudness is undefined there, not zero.

## Running it off the main thread

A ten-minute file is tens of millions of samples; doing this on the main
thread freezes the page for seconds. `DenoiseClient` owns the audio in a
worker, transfers arrays rather than cloning them, and coalesces rapid
control changes to the newest options instead of queueing every one.

```ts
import { DenoiseClient } from '@gagandeep023/audio-enhancer/worker';

const client = new DenoiseClient();
await client.analyze(channels, 48_000, (f) => setProgress(f));  // channels are transferred
const { channels: out, stats } = await client.render(DEFAULT_OPTIONS);
```

Vite, webpack 5 and Parcel all resolve the worker automatically. For a
bundler that cannot trace `new URL(..., import.meta.url)` into a dependency,
pass your own:

```ts
new DenoiseClient({ workerUrl: '/path/to/denoise.worker.js' });
```

For video, point the loader at your copy of the **ESM** ffmpeg core (the UMD
build fails, because @ffmpeg/ffmpeg spawns a module worker where
`importScripts` does not exist):

```ts
import { configureFfmpeg } from '@gagandeep023/audio-enhancer/media';
configureFfmpeg({ coreURL: '/ffmpeg/ffmpeg-core.js', wasmURL: '/ffmpeg/ffmpeg-core.wasm' });
```

## One detail that will bite you otherwise

**RNNoise delays its output by exactly 960 samples** (20 ms, 2 frames).
Measured by cross-correlating a chirp through it: the peak sits at lag 960
with a normalized correlation of 0.9994, falling off sharply either side.

`runRnnoise` realigns for this, so `pass.wet` is sample-aligned with your
input and safe to mix against. If you call the library's C API yourself,
compensate — mixing wet against dry without it comb-filters rather than
blends, and it sounds like a fault in the model rather than in the glue.

## Constraints

- **48 kHz only.** Not a preference: it is the only rate RNNoise accepts.
  Resample before calling in (the browser's `decodeAudioData` on a 48 kHz
  `OfflineAudioContext` does it for free; `./media` does exactly that).
- **Mono per channel.** RNNoise is mono, so stereo runs it twice with
  separate state. Sharing one state across channels smears each channel's
  noise estimate into the other.
- **Trained on speech.** Right tool for a voice over steady noise, wrong tool
  for music source separation.
- **Memory.** Audio is uncompressed `Float32Array`; the original and the
  denoised copy together are ~46 MB per minute of stereo.

## License

MIT © Gagandeep Bhatia

RNNoise by Jean-Marc Valin, via
[@jitsi/rnnoise-wasm](https://github.com/jitsi/rnnoise-wasm).
