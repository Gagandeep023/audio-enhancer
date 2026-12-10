/**
 * Compares two recordings band by band and reports where they differ.
 *
 * Written for the "the bass builds up" case: an overall level change tells
 * you nothing, so every band is reported *relative to the overall loudness
 * change*. A band at 0 moved with everything else; a band at +6 genuinely
 * got louder in the mix.
 *
 *   node scripts/compare-audio.mjs original.wav enhanced.wav
 *
 * Takes anything ffmpeg can read; it converts to 48 kHz WAV first.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Biquad,
  SAMPLE_RATE,
  decodeWav,
  integratedLoudness,
  peakOf,
  toDb,
} from '@gagandeep023/audio-enhancer';

const [, , aPath, bPath] = process.argv;
if (!aPath || !bPath) {
  console.error('usage: node scripts/compare-audio.mjs <original> <enhanced>');
  process.exit(1);
}

const scratch = mkdtempSync(join(tmpdir(), 'cmp-'));

function load(path) {
  const wav = join(scratch, `${Math.random().toString(36).slice(2)}.wav`);
  execFileSync('ffmpeg', [
    '-y', '-i', path, '-ar', String(SAMPLE_RATE), '-ac', '1',
    '-c:a', 'pcm_f32le', wav,
  ], { stdio: 'ignore' });
  const buf = readFileSync(wav);
  const { channels } = decodeWav(
    buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  );
  return channels;
}

/** RMS inside a band, skipping the first second so the filters have settled. */
function bandDb(source, lo, hi) {
  const x = Float32Array.from(source);
  for (const s of Biquad.butterworthLowPass(SAMPLE_RATE, hi, 4)) s.processInPlace(x);
  for (const s of Biquad.butterworthHighPass(SAMPLE_RATE, lo, 4)) s.processInPlace(x);
  const skip = Math.min(SAMPLE_RATE, Math.floor(x.length / 4));
  let sum = 0;
  for (let i = skip; i < x.length; i++) sum += x[i] * x[i];
  return toDb(Math.sqrt(sum / Math.max(1, x.length - skip)));
}

const BANDS = [
  [20, 60, 'sub'],
  [60, 120, 'bass'],
  [120, 250, 'low bass'],
  [250, 500, 'low mid'],
  [500, 1000, 'mid'],
  [1000, 2000, 'upper mid'],
  [2000, 4000, 'presence'],
  [4000, 8000, 'brilliance'],
  [8000, 16000, 'air'],
];

try {
  const a = load(aPath);
  const b = load(bPath);

  const la = integratedLoudness(a, SAMPLE_RATE);
  const lb = integratedLoudness(b, SAMPLE_RATE);
  const overall = la !== null && lb !== null ? lb - la : 0;

  console.log(`original : ${aPath}`);
  console.log(`enhanced : ${bPath}`);
  console.log(
    `loudness : ${la?.toFixed(1) ?? '--'} -> ${lb?.toFixed(1) ?? '--'} LUFS` +
      `  (${overall >= 0 ? '+' : ''}${overall.toFixed(1)} dB overall)`,
  );
  console.log(
    `peak     : ${toDb(peakOf(a)).toFixed(1)} -> ${toDb(peakOf(b)).toFixed(1)} dBFS`,
  );
  console.log(
    '\nband                 orig     enh    change   vs overall',
  );

  const rows = [];
  for (const [lo, hi, name] of BANDS) {
    const da = bandDb(a[0], lo, hi);
    const db = bandDb(b[0], lo, hi);
    rows.push({ name, lo, hi, da, db, rel: db - da - overall });
  }

  for (const r of rows) {
    const n = Math.round(Math.abs(r.rel));
    const bar = (r.rel >= 0 ? '+' : '-').repeat(Math.min(28, n));
    console.log(
      `${r.name.padEnd(11)}${String(r.lo).padStart(5)}-${String(r.hi).padEnd(5)}` +
        `${r.da.toFixed(1).padStart(7)}${r.db.toFixed(1).padStart(8)}` +
        `${(r.db - r.da).toFixed(1).padStart(9)}` +
        `${r.rel >= 0 ? '+' : ''}${r.rel.toFixed(1).padStart(7)}  ${bar}`,
    );
  }

  // The single number that answers "is the bass building up?".
  const low = rows.filter((r) => r.hi <= 250).reduce((m, r) => Math.max(m, r.rel), -99);
  const high = rows.filter((r) => r.lo >= 2000).reduce((m, r) => Math.max(m, r.rel), -99);
  const tilt = low - high;
  console.log(
    `\nlow end vs top end: ${tilt >= 0 ? '+' : ''}${tilt.toFixed(1)} dB` +
      (tilt > 3
        ? '  <-- the bottom end genuinely came up relative to the rest'
        : tilt < -3
          ? '  <-- the result is brighter, not bassier'
          : '  <-- balanced; the bass moved with everything else'),
  );
  if (tilt > 3) {
    console.log(
      `suggested starting point: Bass ${(-Math.min(tilt, 15)).toFixed(0)} dB, ` +
        'or raise the rumble filter toward 110-120 Hz.',
    );
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
