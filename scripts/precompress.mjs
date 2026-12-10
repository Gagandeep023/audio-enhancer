/**
 * Writes a .gz alongside every compressible build artefact so nginx can
 * serve it with gzip_static.
 *
 * The ffmpeg core is 32 MB of wasm that compresses to roughly a third of
 * that. Compressing it on the fly would spend CPU on every cold visit for a
 * byte-identical result, and leaving it uncompressed would trade that for
 * 20 MB of extra transfer.
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createGzip } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');

const COMPRESSIBLE = new Set([
  '.js', '.mjs', '.css', '.html', '.json', '.svg', '.wasm', '.txt', '.xml', '.map',
]);
/** Below this, the gzip header costs more than it saves. */
const MIN_BYTES = 1024;

async function* walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else yield path;
  }
}

/**
 * Emitted by the bundler because onnxruntime-web references it statically,
 * but never actually requested: the runtime loads its wasm from its own
 * pinned jsDelivr URL instead. Verified in the browser network log.
 * Shipping it would be 34 MB of bytes nothing ever asks for.
 */
const NEVER_SERVED = /ort-wasm-.*\.wasm$/;

let count = 0;
let saved = 0;
let dropped = 0;

try {
  for await (const path of walk(dist)) {
    if (path.endsWith('.gz')) continue;
    if (NEVER_SERVED.test(path)) {
      const { size } = await stat(path);
      await rm(path);
      dropped += size;
      continue;
    }
    if (!COMPRESSIBLE.has(extname(path))) continue;

    const { size } = await stat(path);
    if (size < MIN_BYTES) continue;

    await pipeline(
      createReadStream(path),
      createGzip({ level: 9 }),
      createWriteStream(`${path}.gz`),
    );

    const { size: gzipped } = await stat(`${path}.gz`);
    count++;
    saved += size - gzipped;
    if (size > 1_000_000) {
      console.log(
        `  ${path.slice(dist.length + 1)}: ` +
          `${(size / 1e6).toFixed(1)} MB -> ${(gzipped / 1e6).toFixed(1)} MB`,
      );
    }
  }
  console.log(`precompress: ${count} files, ${(saved / 1e6).toFixed(1)} MB saved on the wire`);
  if (dropped > 0) {
    console.log(`           : dropped ${(dropped / 1e6).toFixed(1)} MB of unreferenced wasm`);
  }
} catch (error) {
  if (error.code === 'ENOENT') {
    console.error('precompress: dist/ not found. Run the build first.');
    process.exit(1);
  }
  throw error;
}
