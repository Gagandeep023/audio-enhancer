import styles from './FileBar.module.css';
import { AlertIcon, VideoIcon, WaveIcon } from './Icons';
import { formatBytes, formatDuration } from '@gagandeep023/audio-enhancer/media';

import type { SessionSource } from '../hooks/useAudioSession';
import { SAMPLE_RATE } from '@gagandeep023/audio-enhancer';

interface FileBarProps {
  source: SessionSource;
  processAsMono: boolean;
  onProcessAsMono: (value: boolean) => void;
  onReplace: () => void;
}

/**
 * Duration past which the memory footprint is worth warning about. Audio is
 * held uncompressed at 48 kHz in four places at once (the original and the
 * processed result, each on the page and in the worker), so cost grows fast.
 */
const WARN_SECONDS = 8 * 60;

/** Bytes of float audio per second per channel, times the four live copies. */
const BYTES_PER_SECOND_PER_CHANNEL = SAMPLE_RATE * 4 * 4;

export function FileBar({
  source,
  processAsMono,
  onProcessAsMono,
  onReplace,
}: FileBarProps) {
  const heavy = source.duration > WARN_SECONDS;
  const estimate =
    source.duration * BYTES_PER_SECOND_PER_CHANNEL * source.channelCount;

  return (
    <>
      <div className={styles.bar}>
        <div className={styles.icon}>
          {source.kind === 'video' ? <VideoIcon size={17} /> : <WaveIcon size={17} />}
        </div>
        <div className={styles.info}>
          <div className={styles.name}>{source.name}</div>
          <div className={styles.meta}>
            {formatDuration(source.duration)} · {formatBytes(source.bytes)} ·{' '}
            {source.channelCount === 1 ? 'mono' : `${source.channelCount} ch`} ·{' '}
            {SAMPLE_RATE / 1000} kHz
          </div>
        </div>
        <button type="button" className={styles.replace} onClick={onReplace}>
          Use a different file
        </button>
      </div>

      {heavy && (
        <div className={styles.warn}>
          <AlertIcon size={15} className={styles.warnIcon} />
          <div>
            This is a long file, so working on it entirely in the browser needs
            roughly {formatBytes(estimate)} of memory. It will most likely be
            fine, but if the tab runs out of memory, splitting the file or
            processing it as mono is the way around it.
            {source.channelCount > 1 && (
              <label className={styles.monoToggle}>
                <input
                  type="checkbox"
                  checked={processAsMono}
                  onChange={(event) => onProcessAsMono(event.target.checked)}
                />
                Process as mono next time (halves the memory)
              </label>
            )}
          </div>
        </div>
      )}
    </>
  );
}
