/**
 * Playback and display helpers. Framework-agnostic: no React, just Web
 * Audio and plain arrays.
 */

export { ABPlayer, type ABPlayerHooks, type Side } from './ab-player';
export { computePeaks, vadToBuckets, type Peaks } from './peaks';
