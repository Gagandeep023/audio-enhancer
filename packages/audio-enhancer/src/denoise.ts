/**
 * The RNNoise pass.
 *
 * Split from the package root because `@jitsi/rnnoise-wasm` is a 1.9 MB
 * module with top-level side effects: any bundle that imports it carries it
 * whole, tree-shaking cannot help, and a main thread that only needs the
 * presets or the loudness meter would pay for the neural net it never runs.
 */

export { RnnoiseChannel, loadRnnoise, type RnnoiseModule } from './engine/rnnoise';
export { runRnnoise, type PassProgress } from './engine/denoise';
export { RNNOISE_DELAY } from './engine/constants';
