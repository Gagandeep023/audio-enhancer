declare module '@jitsi/rnnoise-wasm/dist/rnnoise-sync.js' {
  /**
   * Emscripten factory for the rnnoise 0.2 model with the wasm binary inlined
   * as base64, so it resolves synchronously and needs no side-car .wasm file.
   */
  const createRnnoiseModuleSync: () => import('../engine/rnnoise').RnnoiseModule;
  export default createRnnoiseModuleSync;
}
