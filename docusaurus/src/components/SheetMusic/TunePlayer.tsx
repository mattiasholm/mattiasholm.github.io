import React, { useEffect, useRef, useState } from 'react';
import type { MidiBuffer, NoteTimingEvent, TuneObject } from 'abcjs';
import filterStyles from '../filter.module.css';
import styles from './styles.module.css';

type Abcjs = typeof import('abcjs');
type PlayerStatus = 'loading' | 'ready' | 'playing' | 'error';
export type MeasureBounds = { left: number; right: number; line?: number };

const acousticGuitarSteel = 25;
const tuningStorageKey = 'tunes-tuning';

function hasAudioSessionType(session: unknown): session is { type: string } {
  return !!session && typeof session === 'object' && 'type' in session && typeof session.type === 'string';
}

function getNextMeasure(timings: NoteTimingEvent[], event: NoteTimingEvent): MeasureBounds | undefined {
  const index = timings.indexOf(event);
  if (index < 0) {
    return;
  }
  let measureNumber: number | undefined;
  let line: number | undefined;
  let started = false;
  let left = Infinity;
  let right = -Infinity;
  for (let i = index + 1; i < timings.length; i++) {
    const next = timings[i];
    if (next.type !== 'event') {
      continue;
    }
    if (!started) {
      if (!next.measureStart && next.measureNumber === event.measureNumber) {
        continue;
      }
      started = true;
      measureNumber = next.measureNumber;
      line = next.line;
    } else if (next.measureStart || next.measureNumber !== measureNumber || next.line !== line) {
      break;
    }
    if (next.left != null) {
      left = Math.min(left, next.left);
      right = Math.max(right, next.left + (next.width ?? 0));
    }
  }
  return Number.isFinite(left) ? { left, right, line } : undefined;
}

export default function TunePlayer({ abc, visualTune, onPlaybackEvent, onPlaybackStop }: {
  abc: string;
  visualTune: TuneObject | null;
  onPlaybackEvent: (event: NoteTimingEvent | null, nextLine?: NoteTimingEvent, nextMeasure?: MeasureBounds) => void;
  onPlaybackStop: () => void;
}) {
  const [status, setStatus] = useState<PlayerStatus>('loading');
  const [speed, setSpeed] = useState(100);
  const [tuneUp, setTuneUp] = useState(false);
  const libraryRef = useRef<Abcjs | null>(null);
  const tuneRef = useRef<TuneObject | null>(null);
  const visualTuneRef = useRef(visualTune);
  const synthRef = useRef<MidiBuffer | null>(null);
  const timingRef = useRef<InstanceType<Abcjs['TimingCallbacks']> | null>(null);
  const operationRef = useRef(0);
  const audioSessionRef = useRef<{ session: { type: string }; previousType: string } | null>(null);

  useEffect(() => {
    visualTuneRef.current = visualTune;
  }, [visualTune]);

  const stopTiming = () => {
    timingRef.current?.stop();
    timingRef.current = null;
    onPlaybackEvent(null);
  };

  const restoreAudioSession = () => {
    const saved = audioSessionRef.current;
    audioSessionRef.current = null;
    if (saved && saved.session.type === 'playback') {
      try {
        saved.session.type = saved.previousType;
      } catch (cause) {
        console.warn('Unable to restore audio session:', cause);
      }
    }
  };

  useEffect(() => {
    try {
      setTuneUp(localStorage.getItem(tuningStorageKey) === 'Eb');
    } catch (cause) {
      console.warn('Unable to restore tuning preference:', cause);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');

    import('abcjs')
      .then((abcjs) => {
        if (cancelled) {
          return;
        }
        if (!abcjs.synth.supportsAudio()) {
          throw new Error('Audio is not supported in this browser.');
        }
        const [tune] = abcjs.parseOnly(abc);
        if (!tune) {
          throw new Error('Unable to parse the tune for playback.');
        }
        libraryRef.current = abcjs;
        tuneRef.current = tune;
        setStatus('ready');
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          console.error('Unable to prepare tune playback:', cause);
          setStatus('error');
        }
      });

    return () => {
      cancelled = true;
      operationRef.current += 1;
      stopTiming();
      synthRef.current?.stop();
      synthRef.current = null;
      restoreAudioSession();
      libraryRef.current = null;
      tuneRef.current = null;
    };
  }, [abc]);

  const stop = () => {
    operationRef.current += 1;
    stopTiming();
    synthRef.current?.stop();
    synthRef.current = null;
    restoreAudioSession();
    setStatus('ready');
    onPlaybackStop();
  };

  const toggleTuning = () => {
    const nextTuneUp = !tuneUp;
    setTuneUp(nextTuneUp);
    try {
      localStorage.setItem(tuningStorageKey, nextTuneUp ? 'Eb' : 'D');
    } catch (cause) {
      console.warn('Unable to save tuning preference:', cause);
    }
  };

  const play = async () => {
    const abcjs = libraryRef.current;
    const tune = tuneRef.current;
    if (!abcjs || !tune) {
      return;
    }

    const operation = ++operationRef.current;
    setStatus('loading');
    try {
      const session = 'audioSession' in navigator ? navigator.audioSession : null;
      if (hasAudioSessionType(session)) {
        try {
          const previousType = session.type;
          session.type = 'playback';
          audioSessionRef.current = { session, previousType };
        } catch (cause) {
          console.warn('Unable to set playback audio session:', cause);
        }
      }
      const audioContext = abcjs.synth.activeAudioContext();
      await audioContext.resume();
      const synth = new abcjs.synth.CreateSynth();
      const millisecondsPerMeasure = tune.millisecondsPerMeasure() * 100 / speed;
      const result = await synth.init({
        audioContext,
        visualObj: tune,
        millisecondsPerMeasure,
        options: {
          program: acousticGuitarSteel,
          midiTranspose: -12 + (tuneUp ? 1 : 0),
          onEnded: () => {
            if (operation === operationRef.current) {
              stopTiming();
              synthRef.current = null;
              restoreAudioSession();
              setStatus('ready');
              onPlaybackStop();
            }
          },
        },
      });
      if (result.error.length > 0) {
        throw new Error(`Unable to load audio notes: ${result.error.join(', ')}`);
      }
      if (operation !== operationRef.current) {
        return;
      }
      await synth.prime();
      if (operation !== operationRef.current) {
        return;
      }
      if (visualTuneRef.current) {
        timingRef.current = new abcjs.TimingCallbacks(visualTuneRef.current, {
          qpm: Math.round(tune.getBeatsPerMeasure() / millisecondsPerMeasure * 60000),
          eventCallback: (event) => {
            if (event?.measureStart && event.left === null) {
              return;
            }
            const timings = timingRef.current?.noteTimings;
            const nextLine = event && timings?.find((next) =>
              next.type === 'event' && next.milliseconds > event.milliseconds
              && next.line !== event.line && next.top != null && next.height != null,
            );
            const nextMeasure = event && timings ? getNextMeasure(timings, event) : undefined;
            onPlaybackEvent(event, nextLine || undefined, nextMeasure);
          },
        });
      }
      synth.start();
      synthRef.current = synth;
      timingRef.current?.start();
      setStatus('playing');
    } catch (cause) {
      if (operation === operationRef.current) {
        stopTiming();
        synthRef.current?.stop();
        synthRef.current = null;
        restoreAudioSession();
        console.error('Unable to play tune:', cause);
        setStatus('error');
      }
    }
  };

  return (
    <div className={styles.player}>
      <button
        type='button'
        className={`button button--secondary button--sm ${styles.playButton}`}
        disabled={status === 'loading' || status === 'error'}
        onClick={status === 'playing' ? stop : play}
        aria-label={status === 'playing' ? 'Stop' : 'Play'}
        title={status === 'playing' ? 'Stop' : 'Play'}
      >
        <svg aria-hidden='true' focusable='false' width='16' height='16' viewBox='0 0 16 16'>
          {status === 'playing' ? (
            <rect x='1' y='1' width='14' height='14' fill='currentColor' />
          ) : (
            <path d='M2 1L15 8L2 15Z' fill='currentColor' />
          )}
        </svg>
      </button>
      <button
        type='button'
        className={`clean-btn ${styles.tuningButton}`}
        disabled={status === 'loading' || status === 'playing'}
        onClick={toggleTuning}
        aria-label={`Tuning: ${tuneUp ? 'E-flat' : 'D'}. Toggle tuning`}
        aria-pressed={tuneUp}
        title='Toggle between D and Eb tuning'
      >
        {tuneUp ? 'Eb' : 'D'}
      </button>
      <input
        type='range'
        className={filterStyles.rangeSlider}
        aria-label='Playback speed'
        aria-valuetext={`${speed}%`}
        min={50}
        max={150}
        step={25}
        value={speed}
        style={{ backgroundSize: `${speed - 50}% 100%` }}
        disabled={status === 'loading' || status === 'playing'}
        onChange={(event) => setSpeed(Number(event.target.value))}
      />
      <output>{speed}%</output>
      {status === 'error' && <span role='alert'>Unable to play this tune.</span>}
    </div>
  );
}
