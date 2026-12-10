# Audio Enhancer

Removes background noise from audio and video, then lifts a quiet or dull
voice to a real broadcast loudness. Everything runs in the browser: there is
no server, no upload, and no account.

Live at `audio.gagandeep023.com`.

## What it does

Two separate problems, in one pass:

**Noise.** [RNNoise](https://jmvalin.ca/demo/rnnoise/) (a recurrent network
trained to separate speech from steady background noise) compiled to
WebAssembly, running frame by frame at 48 kHz. A strength control blends its
output against the original, so you can stop short of the over-processed,
underwater sound that full suppression gives.

**Level.** A quiet, thin recording is the other half of "I can't hear this".
The output level is set by *measured loudness* to ITU-R BS.1770-4 / EBU R128,
not by peak, so a single stray click cannot hijack the gain and leave the
voice buried. A compressor evens out quiet and loud passages first, a
presence bell around 3 kHz does the "clear" part, and a look-ahead limiter
catches what is left.

## Running it

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # 129 tests
npm run build    # dist/, pre-compressed for nginx
```

## How it is put together

```
src/
  engine/     pure DSP and the wasm wrapper — no DOM, fully unit tested
  media/      decoding, ffmpeg.wasm, microphone capture
  worker/     the worker that owns the audio, and its promise client
  audio/      A/B playback and waveform peak reduction
  components/ UI
  hooks/      the session state machine
```

### The expensive pass runs once

The neural net is the slow part, so it runs exactly once per file and its
output is kept. Every control the user can drag afterwards (strength, tone,
loudness target, compressor, limiter) is a cheap remix of that cached result
against the original, which is why the sliders respond live instead of
re-running the model on every move.

Rapid changes are coalesced: while a render is in flight, only the newest
options are queued, so dragging a slider does not pile up a backlog of
renders that are obsolete by the time they finish.

### Three details worth knowing

**RNNoise delays its output by exactly 960 samples.** Measured by
cross-correlating a chirp through the library: the peak sits at 960 samples
(20 ms, 2 frames) with a normalized correlation of 0.9994, falling off
sharply either side. The denoised signal is realigned by that amount before
anything mixes it against the original. Without this the strength control
would comb-filter rather than blend, and it would sound like a bug in the
model rather than in the glue. There is a regression test pinning it
(`denoise.test.ts`, "returns the denoised signal aligned with the input").

**Loudness is a real BS.1770 implementation,** not an RMS approximation:
K-weighting, 400 ms blocks at 75% overlap, and both the absolute (-70 LUFS)
and relative (-10 LU) gates. It is verified against the EBU Tech 3341 case 1
reference — a stereo 1 kHz sine at -23 dBFS reads -22.993 LUFS, inside the
spec's ±0.1 tolerance.

**The limiter adds no latency.** Offline, the whole signal is visible, so
instead of a delay line the gain curve is smoothed backwards for attack and
forwards for release. Both passes only ever lower gain, so the ceiling
cannot be exceeded afterwards.

### Where the work happens

All DSP lives in a worker. A ten-minute file is tens of millions of samples;
running the model, the loudness measurement and the limiter on the main
thread would freeze the page for seconds at a time.

The worker owns the original and the denoised signal. The page owns the two
AudioBuffers being compared. Arrays are *transferred* rather than cloned at
every hop, because each copy of a long file is hundreds of megabytes.

### What loads when

| | Size | When |
|---|---|---|
| Page | ~272 KB JS + 17 KB CSS | on load |
| RNNoise worker | 2.1 MB (1.4 MB gzipped) | first file |
| ffmpeg core | 32 MB (10.3 MB gzipped) | only for video, or a format the browser cannot decode |

The RNNoise chunk is large because the sync build embeds the newer 0.2 model
as a 1.44 MB wasm. The 112 KB `rnnoise.wasm` in the same package is the
older 0.1 model; the quality difference is the whole product, so the bytes
are worth it. It is lazy and cached, so the landing page stays light.

## Limits, stated plainly

- **Memory.** Audio is held uncompressed at 48 kHz in four places at once
  (original and processed, each on the page and in the worker). That is
  roughly 92 MB per minute of stereo, with brief peaks above that while a
  render is in flight. Comfortable up to around 8 minutes of stereo on a
  typical machine; past that the UI warns and offers mono processing, which
  halves it. There is no hard cap, because the limit is
  the visitor's machine rather than a plan tier.
- **RNNoise is trained on speech.** It is the right tool for a voice over
  steady noise. It is not a music source separator and will not sound good
  on one.
- **Video is remuxed, not re-encoded.** The video stream is copied untouched
  into an MP4. That is lossless and fast, but a codec that cannot live in an
  MP4 container will fail rather than silently re-encode.
- **Browser support.** Needs Web Audio, WebAssembly and module workers:
  Chrome/Edge 91+, Firefox 114+, Safari 16.4+.

## Deploying

Static build, same EC2 box and nginx as the other sites. The vhost is in
[`deploy/nginx/audio.gagandeep023.com`](deploy/nginx/audio.gagandeep023.com).

```bash
# 1. DNS (Route53, resolves in seconds)
aws route53 change-resource-record-sets --hosted-zone-id Z09265902PTPNK0PHQRMY --change-batch '{
  "Changes":[{"Action":"UPSERT","ResourceRecordSet":{
    "Name":"audio.gagandeep023.com.","Type":"A","TTL":300,
    "ResourceRecords":[{"Value":"13.127.38.204"}]}}]}'

# 2. Build (postbuild pre-compresses dist for gzip_static)
npm run build

# 3. Ship
rsync -avz --delete dist/ root@13.127.38.204:/root/apps/audio-enhancer/dist/

# 4. nginx + cert, once
scp deploy/nginx/audio.gagandeep023.com root@13.127.38.204:/etc/nginx/sites-available/
ssh root@13.127.38.204 '
  ln -sf /etc/nginx/sites-available/audio.gagandeep023.com /etc/nginx/sites-enabled/ &&
  nginx -t && systemctl reload nginx &&
  certbot --nginx -d audio.gagandeep023.com --non-interactive --agree-tos --redirect'
```

Notes specific to this site:

- `gzip_static on` is doing real work here: it turns the 32 MB ffmpeg core
  into a 10.3 MB transfer without re-compressing it on every request. The
  `.gz` files come from `scripts/postbuild`.
- **There is no `types { ... }` block, deliberately.** An nginx types block
  *replaces* the inherited MIME map instead of extending it, so declaring
  `application/wasm wasm;` alone served every other file — `index.html`
  included — as `application/octet-stream`. With `nosniff` set, Chrome then
  refused to render the page and aborted the navigation, while `curl`
  reported a clean 200 because it ignores content types. nginx 1.21+ already
  maps wasm correctly on its own.
- **Security headers live in a snippet included at every level**, because
  nginx's `add_header` inheritance is all-or-nothing: a single `add_header`
  inside a `location` discards every header inherited from the server block.
  Setting the CSP once at server level left the HTML document with none.
- No `/api` proxy. There is no backend, like `pdf.gagandeep023.com`.
- The vhost ships a CSP of `default-src 'self'`, which enforces the
  no-third-party claim rather than just asserting it.

Verify a deploy with:

```bash
curl -sI https://audio.gagandeep023.com/ | grep -iE 'content-type|content-security'
# must be text/html, and the CSP must be present
curl -sI -H 'Accept-Encoding: gzip' https://audio.gagandeep023.com/ffmpeg/ffmpeg-core.wasm \
  | grep -iE 'content-type|content-encoding'
# must be application/wasm + gzip
```

## Credit

[RNNoise](https://github.com/xiph/rnnoise) by Jean-Marc Valin, via
[@jitsi/rnnoise-wasm](https://github.com/jitsi/rnnoise-wasm).
[ffmpeg.wasm](https://ffmpegwasm.netlify.app/) for container work.
[lamejs](https://github.com/gilesey/lamejs) for MP3 encoding.
