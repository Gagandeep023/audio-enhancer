/**
 * Lossy encoding.
 *
 * Split from the package root because lamejs is 260 KB and, like any
 * sizeable third-party bundle, is not tree-shakeable once referenced. The
 * lossless WAV writer stays on the root entry, since it is hand-written and
 * costs nothing to carry.
 */

export { MP3_BITRATES, encodeMp3, type Mp3Bitrate } from './engine/mp3';
