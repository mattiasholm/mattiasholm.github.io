import React, { useEffect, useRef, useState } from 'react';
import TunePlayer from './TunePlayer';
import styles from './styles.module.css';

const viewStorageKey = 'tunes-view';

export default function SheetMusic({ abc }: { abc: string }) {
  const musicRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  const [showAbc, setShowAbc] = useState(false);

  useEffect(() => {
    try {
      setShowAbc(localStorage.getItem(viewStorageKey) === 'abc');
    } catch (cause) {
      console.warn('Unable to restore tune display preference:', cause);
    }
  }, []);

  useEffect(() => {
    if (showAbc) {
      return;
    }

    let cancelled = false;
    const element = musicRef.current;
    setError(false);

    import('abcjs')
      .then((abcjs) => {
        if (!cancelled && element) {
          abcjs.renderAbc(element, abc, {
            responsive: 'resize',
            selectTypes: false,
            tablature: [{ instrument: 'violin' }],
          });
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          console.error('Unable to render sheet music:', cause);
          setError(true);
        }
      });

    return () => {
      cancelled = true;
      element?.replaceChildren();
    };
  }, [abc, showAbc]);

  const toggleView = () => {
    const nextShowAbc = !showAbc;
    setShowAbc(nextShowAbc);
    try {
      localStorage.setItem(viewStorageKey, nextShowAbc ? 'abc' : 'sheet');
    } catch (cause) {
      console.warn('Unable to save tune display preference:', cause);
    }
  };

  return (
    <>
      <div className={styles.toggle}>
        <TunePlayer abc={abc} />
        <button
          type='button'
          className={`clean-btn ${styles.toggleButton}`}
          onClick={toggleView}
          aria-label={showAbc ? 'Show sheet music (currently ABC)' : 'Show ABC (currently sheet music)'}
          title={showAbc ? 'ABC notation' : 'Sheet music'}
        >
          <span aria-hidden='true' className={showAbc ? undefined : styles.note}>{showAbc ? 'ABC' : '♪'}</span>
        </button>
      </div>
      {error && !showAbc && <p role='alert'>Unable to display sheet music.</p>}
      <div className={styles.scroll} hidden={showAbc}>
        <div className={styles.music}>
          <div ref={musicRef} />
        </div>
      </div>
      {showAbc && <pre className={styles.abc}><code>{abc}</code></pre>}
    </>
  );
}
