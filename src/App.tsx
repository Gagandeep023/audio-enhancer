import { useCallback, useEffect } from 'react';
import styles from './App.module.css';
import { Autotune } from './components/Autotune';
import { Controls } from './components/Controls';
import { Dropzone, type Intent } from './components/Dropzone';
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
import { ROUTES, useRoute } from './hooks/useRoute';
import { isRecordingSupported } from '@gagandeep023/audio-enhancer/media';

type View = 'upload' | 'record' | 'speak' | 'studio';

export default function App() {
  const session = useAudioSession();
  const transcription = useTranscription(session.player);
  const voice = useVoiceStudio();
  const route = useRoute();

  /**
   * Both derived from the URL rather than mirrored into state, so back,
   * forward and a pasted link all behave without an effect keeping two
   * copies in step. A loaded file turns the file-shaped routes into the
   * studio; /speak and /record have nothing to do with a file.
   */
  const intent: Intent = ROUTES[route.path].intent;
  const routeView = ROUTES[route.path].view as View;
  const view: View =
    session.source && routeView === 'upload' ? 'studio' : routeView;

  const loadFile = useCallback(
    (file: File, picked: Intent = 'enhance') => {
      // Reflect the choice in the URL; the view follows from it.
      route.go(
        picked === 'transcribe' ? '/transcribe' : picked === 'pitch' ? '/pitch' : '/enhance',
        true,
      );
      transcription.clear();
      void session.loadFile(file);
    },
    [route, session, transcription],
  );

  // Reveal whichever panel the visitor asked for. Transcription and pitch
  // correction live below the fold, which is exactly why nobody found them.
  useEffect(() => {
    if (session.status !== 'ready' || intent === 'enhance') return;
    const id = intent === 'transcribe' ? 'panel-transcribe' : 'panel-pitch';
    const timer = setTimeout(
      () => document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' }),
      150,
    );
    return () => clearTimeout(timer);
  }, [intent, session.status]);

  const startOver = useCallback(() => {
    session.reset();
    transcription.clear();
    route.go('/');
  }, [route, session, transcription]);

  const busy =
    session.status === 'decoding' ||
    session.status === 'analyzing' ||
    session.status === 'rendering';
  const interactive = session.status === 'ready';

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <button
          type="button"
          className={styles.brand}
          onClick={startOver}
          aria-label="Back to the start"
        >
          <span className={styles.mark}>
            <WaveIcon size={16} />
          </span>
          Audio Enhancer
          <span className={styles.brandSub}>noise out, voice up</span>
        </button>
        <div className={styles.headerActions}>
          <a href="https://gagandeep023.com/directory" className={styles.everything}>
            <span className={styles.everythingFull}>Everything by Gagan</span>
            <span className={styles.everythingShort}>Everything</span>
          </a>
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

      <main className={`${styles.main} ${view === 'studio' ? styles.mainStudio : ''}`}>
        {session.error && (
          <div className={styles.error}>
            <AlertIcon size={17} className={styles.errorIcon} />
            <span>{session.error}</span>
          </div>
        )}

        {view === 'upload' && (
          <Dropzone
            activeIntent={intent}
            onFile={loadFile}
            onRecord={() => route.go('/record')}
            onSpeak={() => route.go('/speak')}
            recordingSupported={isRecordingSupported()}
          />
        )}

        {view === 'record' && (
          <Recorder onRecorded={loadFile} onCancel={() => route.go('/')} />
        )}

        {view === 'speak' && (
          <>
            <button type="button" className={styles.startOver} onClick={() => route.go('/')}>
              Back
            </button>
            <VoiceStudio state={voice} />
          </>
        )}

        {view === 'studio' && (
          <div className={styles.studio}>
            {/* Left: the file, the before/after waveform, the transport and
                what the enhancement measured. The whole column is pinned, so
                it stays on screen however far the settings scroll. */}
            <div className={styles.studioLeft}>
              <div className={styles.audioPane}>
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

                <StatsPanel stats={session.stats} noise={session.noise} />
              </div>
            </div>

            {/* Right: every setting, in the order you reach for them. All the
                scrolling happens here, past the pinned player on its left. */}
            <div className={styles.studioRight}>
              <Controls
                options={session.options}
                preset={session.preset}
                disabled={busy}
                rumble={session.rumble}
                autoStrength={session.autoStrength}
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

                  <div id="panel-pitch" className={styles.panel}>
                    <Autotune state={session.autotune} disabled={!interactive} />
                  </div>

                  <div id="panel-transcribe" className={styles.panel}>
                    <Transcribe
                      transcription={transcription}
                      baseName={session.source.name.replace(/\.[^.]+$/, '')}
                      currentTime={session.currentTime}
                      disabled={!interactive}
                      onSeek={(seconds) => session.player.seek(seconds)}
                    />
                  </div>
                </>
              )}
            </div>
          </div>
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
