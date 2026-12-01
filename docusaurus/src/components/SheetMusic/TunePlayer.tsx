import React, { useEffect, useRef, useState } from 'react';
import type { MidiBuffer, TuneObject } from 'abcjs';
import filterStyles from '../filter.module.css';
import styles from './styles.module.css';

type Abcjs = typeof import('abcjs');
type PlayerStatus = 'loading' | 'ready' | 'playing' | 'error';

const acousticGuitarSteel = 25;
const tuningStorageKey = 'tunes-tuning';

function hasAudioSessionType(session: unknown): session is { type: string } {
  return !!session && typeof session === 'object' && 'type' in session && typeof session.type === 'string';
}

export default function TunePlayer({ abc }: { abc: string }) {
  const [status, setStatus] = useState<PlayerStatus>('loading');
  const [speed, setSpeed] = useState(100);
  const [tuneUp, setTuneUp] = useState(false);
  const libraryRef = useRef<Abcjs | null>(null);
  const tuneRef = useRef<TuneObject | null>(null);
  const synthRef = useRef<MidiBuffer | null>(null);
  const operationRef = useRef(0);
  const audioSessionRef = useRef<{ session: { type: string }; previousType: string } | null>(null);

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
      synthRef.current?.stop();
      synthRef.current = null;
      restoreAudioSession();
      libraryRef.current = null;
      tuneRef.current = null;
    };
  }, [abc]);

  const stop = () => {
    operationRef.current += 1;
    synthRef.current?.stop();
    synthRef.current = null;
    restoreAudioSession();
    setStatus('ready');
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
      const result = await synth.init({
        audioContext,
        visualObj: tune,
        millisecondsPerMeasure: tune.millisecondsPerMeasure() * 100 / speed,
        options: {
          program: acousticGuitarSteel,
          midiTranspose: -12 + (tuneUp ? 1 : 0),
          onEnded: () => {
            if (operation === operationRef.current) {
              synthRef.current = null;
              restoreAudioSession();
              setStatus('ready');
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
      synth.start();
      synthRef.current = synth;
      setStatus('playing');
    } catch (cause) {
      if (operation === operationRef.current) {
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
