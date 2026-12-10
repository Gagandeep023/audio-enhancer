import { useCallback, useState } from 'react';
import styles from './App.module.css';
import { Autotune } from './components/Autotune';
import { Controls } from './components/Controls';
import { Dropzone } from './components/Dropzone';
import { ExportBar } from './components/ExportBar';
import { FileBar } from './components/FileBar';
import { AlertIcon, LockIcon, WaveIcon } from './components/Icons';
import { Progress } from './components/Progress';
import { Recorder } from './components/Recorder';
import { StatsPanel } from './components/StatsPanel';
import { Transcribe } from './components/Transcribe';
import { Transport } from './components/Transport';
import { VoiceStudio } from './components/VoiceStudio';
import { Waveform } from './components/Waveform';
import { useAudioSession } from './hooks/useAudioSession';
import { useTranscription } from './hooks/useTranscription';
import { useVoiceStudio } from './hooks/useVoiceStudio';
import { isRecordingSupported } from '@gagandeep023/audio-enhancer/media';

type View = 'upload' | 'record' | 'speak' | 'studio';

export default function App() {
  const session = useAudioSession();
  const transcription = useTranscription(session.player);
  const voice = useVoiceStudio();
  const [view, setView] = useState<View>('upload');

  const loadFile = useCallback(
    (file: File) => {
      setView('studio');
      transcription.clear();
      void session.loadFile(file);
    },
    [session, transcription],
  );

  const startOver = useCallback(() => {
    session.reset();
    transcription.clear();
    setView('upload');
  }, [session, transcription]);

  const busy =
    session.status === 'decoding' ||
    session.status === 'analyzing' ||
    session.status === 'rendering';
  const interactive = session.status === 'ready';

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <span className={styles.mark}>
            <WaveIcon size={16} />
          </span>
          Audio Enhancer
          <span className={styles.brandSub}>noise out, voice up</span>
        </div>
        <div className={styles.headerActions}>
          <span className={styles.privacy}>
            <LockIcon />
            Runs in your browser
          </span>
          {(view === 'studio' || view === 'speak') && (
            <button type="button" className={styles.startOver} onClick={startOver}>
              Start over
            </button>
          )}
        </div>
      </header>

      <main className={styles.main}>
        {session.error && (
          <div className={styles.error}>
            <AlertIcon size={17} className={styles.errorIcon} />
            <span>{session.error}</span>
          </div>
        )}

        {view === 'upload' && (
          <Dropzone
            onFile={loadFile}
            onRecord={() => setView('record')}
            onSpeak={() => setView('speak')}
            recordingSupported={isRecordingSupported()}
          />
        )}

        {view === 'record' && (
          <Recorder onRecorded={loadFile} onCancel={() => setView('upload')} />
        )}

        {view === 'speak' && (
          <>
            <button type="button" className={styles.startOver} onClick={() => setView('upload')}>
              Back
            </button>
            <VoiceStudio state={voice} />
          </>
        )}

        {view === 'studio' && (
          <>
            {session.source && (
              <FileBar
                source={session.source}
                processAsMono={session.processAsMono}
                onProcessAsMono={session.setProcessAsMono}
                onReplace={startOver}
              />
            )}

            <Waveform
              before={session.peaksBefore}
              after={session.peaksAfter}
              vad={session.vad}
              frameSize={session.frameSize}
              frames={session.frames}
              duration={session.duration}
              currentTime={session.currentTime}
              side={session.side}
              onSeek={(seconds) => session.player.seek(seconds)}
            />

            <Transport
              playing={session.playing}
              disabled={!interactive}
              side={session.side}
              onToggle={() => void session.player.toggle()}
              onSide={session.setSide}
            />

            {session.progress && <Progress progress={session.progress} />}

            <StatsPanel stats={session.stats} />

            <Controls
              options={session.options}
              preset={session.preset}
              disabled={busy}
              onPreset={session.applyPreset}
              onChange={session.setOption}
            />

            {session.source && (
              <>
                <ExportBar
                  kind={session.source.kind}
                  disabled={!interactive}
                  exporting={session.exporting}
                  onExport={(formatId) => void session.exportAs(formatId)}
                />

                <Autotune state={session.autotune} disabled={!interactive} />

                <Transcribe
                  transcription={transcription}
                  baseName={session.source.name.replace(/\.[^.]+$/, '')}
                  currentTime={session.currentTime}
                  disabled={!interactive}
                  onSeek={(seconds) => session.player.seek(seconds)}
                />
              </>
            )}
          </>
        )}
      </main>

      <footer className={styles.footer}>
        <p>
          Noise suppression by <strong>RNNoise</strong>, compiled to WebAssembly.
          Loudness measured to ITU-R BS.1770-4 / EBU R128.
        </p>
        <p>
          Nothing is uploaded. Every stage runs on this page, in a worker
          thread, on your own machine.
        </p>
      </footer>
    </div>
  );
}
