/**
 * Runs the processing core off the main thread.
 *
 * The worker keeps the original and the denoised signal, so the neural net
 * runs once per file and every later control change is a cheap re-render.
 * Rapid changes are coalesced to the newest options rather than queued.
 */

export {
  DenoiseClient,
  type AnalyzeResult,
  type DenoiseClientOptions,
  type EncodeOutput,
  type ProgressHandler,
  type RenderOutput,
} from './client';

export {
  ENCODE_TARGETS,
  type EncodeFormatId,
  type EncodeTarget,
  type RenderStats,
  type WorkerRequest,
  type WorkerResponse,
  type WorkerStage,
} from './protocol';
