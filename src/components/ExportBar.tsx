import { useState } from 'react';
import styles from './ExportBar.module.css';
import { AlertIcon, DownloadIcon, SpinnerIcon } from './Icons';
import {
  FFMPEG_DOWNLOAD_BYTES,
  formatBytes,
  formatsFor,
  isFfmpegLoaded,
  type MediaKind,
} from '@gagandeep023/audio-enhancer/media';

interface ExportBarProps {
  kind: MediaKind;
  disabled: boolean;
  exporting: string | null;
  onExport: (formatId: string) => void;
}

export function ExportBar({ kind, disabled, exporting, onExport }: ExportBarProps) {
  const formats = formatsFor(kind);
  // Video sessions already paid for ffmpeg, so default them to the export
  // that keeps the picture; audio sessions default to lossless WAV.
  const [selected, setSelected] = useState(
    kind === 'video' ? 'video' : 'wav16',
  );
  const format = formats.find((f) => f.id === selected) ?? formats[0];
  const needsDownload = format.needsFfmpeg && !isFfmpegLoaded();

  return (
    <div className={styles.bar}>
      <div className={styles.field}>
        <label className={styles.label} htmlFor="export-format">
          Export as
        </label>
        <select
          id="export-format"
          className={styles.select}
          value={format.id}
          disabled={disabled}
          onChange={(event) => setSelected(event.target.value)}
        >
          {formats.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      <button
        type="button"
        className={styles.button}
        disabled={disabled || exporting !== null}
        onClick={() => onExport(format.id)}
      >
        {exporting ? (
          <SpinnerIcon className={styles.spin} />
        ) : (
          <DownloadIcon />
        )}
        {exporting ? 'Working...' : 'Download'}
      </button>

      <div className={styles.note}>{format.description}</div>

      {needsDownload && (
        <div className={styles.warn}>
          <AlertIcon size={15} className={styles.warnIcon} />
          <span>
            This format needs the ffmpeg engine, a one-time{' '}
            {formatBytes(FFMPEG_DOWNLOAD_BYTES)} download for this tab. The
            WAV and MP3 options need nothing extra and are ready now.
          </span>
        </div>
      )}
    </div>
  );
}
