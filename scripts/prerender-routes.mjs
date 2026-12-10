/**
 * Emits a static HTML file per route with its own title, description and
 * canonical URL.
 *
 * The app sets document.title as it navigates, which is fine for a person
 * but invisible to anything that only fetches the HTML: a crawler, or the
 * link preview in a chat app. Shareable URLs that all preview as the same
 * generic page are only half a feature.
 *
 * This is not a prerender -- the body still comes from the SPA. It only
 * fixes what is in <head>, which is the part nothing else can see.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const SITE = 'https://audio.gagandeep023.com';

const ROUTES = {
  '/enhance': {
    title: 'Clean up a noisy recording, in your browser · Audio Enhancer',
    description:
      'Remove background noise from audio and video, then lift a quiet or dull voice to a real broadcast loudness. Runs entirely in your browser, nothing is uploaded.',
  },
  '/transcribe': {
    title: 'Transcribe audio to text, in your browser · Audio Enhancer',
    description:
      'Turn speech into text with timestamps and export plain text, SRT or WebVTT subtitles. Runs in your browser; your audio never leaves the machine.',
  },
  '/speak': {
    title: 'Text to speech in 28 voices · Audio Enhancer',
    description:
      'Read any text aloud in one of 28 voices and download it as a WAV. Free, no account, and it runs in your browser.',
  },
  '/pitch': {
    title: 'Correct the pitch of a vocal · Audio Enhancer',
    description:
      'Pull a vocal onto the nearest note of a scale, with control over strength, retune speed, tolerance and how much vibrato survives.',
  },
  '/record': {
    title: 'Record and clean up your voice · Audio Enhancer',
    description:
      'Record straight from your microphone, then strip the noise and lift it to a usable loudness. The browser never uploads the recording.',
  },
};

const template = readFileSync(join(dist, 'index.html'), 'utf-8');
let written = 0;

for (const [route, meta] of Object.entries(ROUTES)) {
  let html = template
    .replace(/<title>[^<]*<\/title>/, `<title>${meta.title}</title>`)
    .replace(
      /(<meta name="description" content=")[^"]*(")/,
      `$1${meta.description}$2`,
    )
    .replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${meta.title}$2`)
    .replace(
      /(<meta property="og:description" content=")[^"]*(")/,
      `$1${meta.description}$2`,
    );

  // A canonical, so the five routes are not read as duplicates of each other.
  html = html.replace(
    '</head>',
    `  <link rel="canonical" href="${SITE}${route}" />\n  </head>`,
  );

  const dir = join(dist, route.slice(1));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), html);
  written++;
}

console.log(`prerender-routes: ${written} routes given their own <head>`);
