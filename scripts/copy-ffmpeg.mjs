/**
 * Copies the ffmpeg.wasm ESM core into public/ so it is served from our own
 * origin instead of a CDN.
 *
 * It has to be the ESM build: @ffmpeg/ffmpeg spawns a module worker, where
 * importScripts does not exist, so the worker falls back to a dynamic
 * import() and needs a module with a default export.
 *
 * The .wasm is 32 MB, which is why it is fetched lazily and only for video.
 */
import { copyFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const from = join(root, 'node_modules/@ffmpeg/core/dist/esm');
const to = join(root, 'public/ffmpeg');

mkdirSync(to, { recursive: true });

for (const name of ['ffmpeg-core.js', 'ffmpeg-core.wasm']) {
  const source = join(from, name);
  const target = join(to, name);
  try {
    const sourceStat = statSync(source);
    let fresh = false;
    try {
      const targetStat = statSync(target);
      fresh = targetStat.size === sourceStat.size && targetStat.mtimeMs >= sourceStat.mtimeMs;
    } catch {
      fresh = false;
    }
    if (fresh) {
      console.log(`ffmpeg: ${name} already current`);
      continue;
    }
    copyFileSync(source, target);
    console.log(`ffmpeg: copied ${name} (${(sourceStat.size / 1e6).toFixed(1)} MB)`);
  } catch (error) {
    console.error(`ffmpeg: could not copy ${name} from ${from}`);
    throw error;
  }
}
