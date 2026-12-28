import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { NoteTimingEvent, TuneObject } from 'abcjs';
import TunePlayer from './TunePlayer';
import type { MeasureBounds } from './TunePlayer';
import styles from './styles.module.css';

const viewStorageKey = 'tunes-view';
const minimumScorePadding = 15;

function renderAbc(abc: string, event: NoteTimingEvent | null): React.ReactNode {
  const starts = event?.startCharArray ?? [];
  const ends = event?.endCharArray ?? [];
  const ranges = starts
    .map((start, index) => ({ start, end: ends[index] }))
    .filter(({ start, end }) => Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end > start && end <= abc.length)
    .sort((a, b) => a.start - b.start);
  const parts: React.ReactNode[] = [];
  let position = 0;
  for (const { start, end } of ranges) {
    if (end <= position) {
      continue;
    }
    const from = Math.max(start, position);
    parts.push(abc.slice(position, from));
    parts.push(<span key={from} className={styles.playingAbc}>{abc.slice(from, end)}</span>);
    position = end;
  }
  parts.push(abc.slice(position));
  return parts;
}

export default function SheetMusic({ abc, downloadUrl }: { abc: string; downloadUrl: string }) {
  const musicRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const abcRef = useRef<HTMLElement>(null);
  const lastAbcLine = useRef<number | null>(null);
  const hasAbcAutoScrolled = useRef(false);
  const lastScrolledLine = useRef<string | null>(null);
  const lastHorizontalMeasure = useRef<string | null>(null);
  const lastLineTop = useRef<number | null>(null);
  const hasAutoScrolled = useRef(false);
  const downloadInProgress = useRef(false);
  const [error, setError] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [preparingDownload, setPreparingDownload] = useState(false);
  const [showAbc, setShowAbc] = useState(false);
  const [visualTune, setVisualTune] = useState<TuneObject | null>(null);
  const [playback, setPlayback] = useState<{
    event: NoteTimingEvent;
    nextLine?: NoteTimingEvent;
    nextMeasure?: MeasureBounds;
  } | null>(null);
  const playbackEvent = playback?.event ?? null;
  const handlePlaybackEvent = useCallback((event: NoteTimingEvent | null, nextLine?: NoteTimingEvent, nextMeasure?: MeasureBounds) => {
    setPlayback(event ? { event, nextLine, nextMeasure } : null);
  }, []);
  const handlePlaybackStop = useCallback(() => {
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    scrollRef.current?.scrollTo({ left: 0, behavior });
    window.scrollTo({ top: 0, behavior });
  }, []);
  const handleDownloadPdf = async () => {
    if (downloadInProgress.current) {
      return;
    }
    downloadInProgress.current = true;
    setDownloadError(null);
    setPreparingDownload(true);
    const container = document.createElement('div');
    container.style.cssText = 'position:fixed;left:-10000px;top:0;width:190mm;color:black;background:white;';
    document.body.append(container);
    try {
      const [abcjs, { jsPDF }, { svg2pdf }] = await Promise.all([
        import('abcjs'),
        import('jspdf'),
        import('svg2pdf.js'),
      ]);
      const [tune] = abcjs.renderAbc(container, abc, {
        responsive: 'resize',
        selectTypes: false,
        oneSvgPerLine: true,
        tablature: [{ instrument: 'violin' }],
      });
      const sections = [...container.querySelectorAll('svg')];
      if (!tune || sections.length === 0) {
        throw new Error('Unable to render sheet music for PDF.');
      }

      const pdf = new jsPDF({ format: 'a4', unit: 'mm' });
      pdf.setProperties({ title: tune.metaText.title || 'Sheet music' });
      const margin = 10;
      const pageWidth = pdf.internal.pageSize.getWidth() - 2 * margin;
      const pageHeight = pdf.internal.pageSize.getHeight() - 2 * margin;
      let y = margin;
      for (const section of sections) {
        const viewBox = section.viewBox.baseVal;
        const bounds = section.getBBox();
        const left = Math.min(viewBox.x, bounds.x - 1);
        const top = Math.min(viewBox.y, bounds.y - 1);
        const right = Math.max(viewBox.x + viewBox.width, bounds.x + bounds.width + 1);
        const bottom = Math.max(viewBox.y + viewBox.height, bounds.y + bounds.height + 1);
        const width = right - left;
        const height = bottom - top;
        if (!(width > 0 && height > 0)) {
          throw new Error('Invalid sheet music dimensions.');
        }
        section.setAttribute('viewBox', `${left} ${top} ${width} ${height}`);
        const scale = Math.min(pageWidth / width, pageHeight / height);
        const sectionWidth = width * scale;
        const sectionHeight = height * scale;
        if (y + sectionHeight > margin + pageHeight + 0.001) {
          pdf.addPage();
          y = margin;
        }
        await svg2pdf(section, pdf, { x: margin, y, width: sectionWidth, height: sectionHeight });
        y += sectionHeight;
      }
      const fileName = decodeURIComponent(downloadUrl.split('/').at(-1) ?? 'tune.abc').replace(/\.abc$/i, '.pdf');
      pdf.save(fileName);
    } catch (cause) {
      console.error('Unable to create sheet music PDF:', cause);
      setDownloadError('Unable to create the PDF download.');
    } finally {
      container.remove();
      downloadInProgress.current = false;
      setPreparingDownload(false);
    }
  };

  useLayoutEffect(() => {
    const code = abcRef.current;
    const highlight = code?.querySelector<HTMLElement>(`.${styles.playingAbc}`);
    if (!showAbc || !playbackEvent || !code || !highlight) {
      lastAbcLine.current = null;
      hasAbcAutoScrolled.current = false;
      return;
    }

    const bounds = highlight.getBoundingClientRect();
    const codeBounds = code.getBoundingClientRect();
    const lineHeight = parseFloat(window.getComputedStyle(code).lineHeight) || bounds.height;
    const line = Math.round((bounds.top - codeBounds.top) / lineHeight);
    if (line === lastAbcLine.current) {
      return;
    }
    const navbar = document.querySelector<HTMLElement>('.navbar');
    const top = Math.max(0, navbar?.getBoundingClientRect().bottom ?? 0) + 16;
    const bottom = window.innerHeight - 16;
    const lookaheadBottom = bounds.bottom + 4 * lineHeight;
    const targetBottom = hasAbcAutoScrolled.current ? lookaheadBottom : Math.min(lookaheadBottom, codeBounds.bottom);
    const distance = bounds.top < top ? bounds.top - top : Math.max(0, Math.min(targetBottom - bottom, bounds.top - top));
    lastAbcLine.current = line;
    if (distance) {
      const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
      window.scrollBy({ top: distance, behavior });
      hasAbcAutoScrolled.current = true;
    }
  }, [playbackEvent, showAbc]);

  useLayoutEffect(() => {
    const svg = musicRef.current?.querySelector('svg');
    if (showAbc || !svg || playbackEvent?.left == null || playbackEvent.top == null || playbackEvent.height == null) {
      lastScrolledLine.current = null;
      lastHorizontalMeasure.current = null;
      lastLineTop.current = null;
      hasAutoScrolled.current = false;
      return;
    }
    let cursorX = playbackEvent.left;
    let closestDistance = Infinity;
    for (const elements of playbackEvent.elements ?? []) {
      for (const element of elements) {
        for (const notehead of element.querySelectorAll<SVGGraphicsElement>('.abcjs-notehead')) {
          const bounds = notehead.getBBox();
          const center = bounds.x + bounds.width / 2;
          const distance = center - playbackEvent.left;
          if (distance >= 0 && distance < closestDistance) {
            cursorX = center;
            closestDistance = distance;
          }
        }
      }
    }
    const cursor = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    cursor.classList.add(styles.playbackCursor);
    cursor.setAttribute('aria-hidden', 'true');
    cursor.setAttribute('x1', String(cursorX));
    cursor.setAttribute('x2', String(cursorX));
    cursor.setAttribute('y1', String(playbackEvent.top));
    cursor.setAttribute('y2', String(playbackEvent.top + playbackEvent.height));
    svg.appendChild(cursor);

    const bounds = cursor.getBoundingClientRect();
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    const scroll = scrollRef.current;
    if (scroll && scroll.scrollWidth > scroll.clientWidth) {
      const scrollBounds = scroll.getBoundingClientRect();
      const margin = Math.min(32, scroll.clientWidth / 4);
      const leftEdge = scrollBounds.left + scroll.clientLeft + margin;
      const rightEdge = scrollBounds.left + scroll.clientLeft + scroll.clientWidth - margin;
      const cursorOffscreen = bounds.left < scrollBounds.left + scroll.clientLeft
        || bounds.right > scrollBounds.left + scroll.clientLeft + scroll.clientWidth;
      const nextMeasure = playback?.nextMeasure;
      const measureKey = `${playbackEvent.line}:${playbackEvent.measureNumber}:${nextMeasure?.line}:${nextMeasure?.left}:${nextMeasure?.right}`;
      if (measureKey !== lastHorizontalMeasure.current || bounds.left < leftEdge || bounds.right > rightEdge) {
        let targetRight = bounds.right;
        let scrollDistance: number | undefined;
        const matrix = svg.getScreenCTM();
        if (nextMeasure && matrix) {
          const nextLeft = new DOMPoint(nextMeasure.left, playbackEvent.top).matrixTransform(matrix).x;
          const nextRight = new DOMPoint(nextMeasure.right, playbackEvent.top).matrixTransform(matrix).x;
          if (nextLeft >= bounds.left) {
            const combinedRight = Math.max(targetRight, nextRight);
            if (combinedRight - bounds.left <= rightEdge - leftEdge) {
              targetRight = combinedRight;
            } else if (nextMeasure.line === playbackEvent.line) {
              const desired = nextRight - rightEdge;
              scrollDistance = Math.max(bounds.right - rightEdge, Math.min(bounds.left - leftEdge, desired));
            }
          }
        }
        if (scrollDistance == null && bounds.left < leftEdge) {
          scrollDistance = bounds.left - leftEdge;
        } else if (scrollDistance == null && targetRight > rightEdge) {
          scrollDistance = targetRight - rightEdge;
        }
        if (scrollDistance) {
          const scrollBehavior = cursorOffscreen ? 'instant' : behavior;
          scroll.scrollBy({ left: scrollDistance, behavior: scrollBehavior });
        }
        lastHorizontalMeasure.current = measureKey;
      }
    }
    const lineKey = `${playbackEvent.line ?? playbackEvent.top}:${playback?.nextLine?.line ?? playback?.nextLine?.top ?? ''}`;
    if (lineKey !== lastScrolledLine.current) {
      const navbar = document.querySelector<HTMLElement>('.navbar');
      const top = Math.max(0, navbar?.getBoundingClientRect().bottom ?? 0) + 16;
      const bottom = window.innerHeight - 16;
      let targetTop = bounds.top;
      let targetBottom = bounds.bottom;
      let scrollDistance: number | undefined;
      const nextLine = playback?.nextLine;
      const matrix = svg.getScreenCTM();
      if (nextLine?.top != null && nextLine.height != null && matrix) {
        const nextTop = new DOMPoint(0, nextLine.top).matrixTransform(matrix).y;
        const nextBottom = new DOMPoint(0, nextLine.top + nextLine.height).matrixTransform(matrix).y;
        const combinedTop = Math.min(targetTop, nextTop);
        const combinedBottom = Math.max(targetBottom, nextBottom);
        if (combinedBottom - combinedTop <= bottom - top) {
          targetTop = combinedTop;
          targetBottom = combinedBottom;
        } else if (bounds.height <= bottom - top) {
          const desired = nextTop < bounds.top ? nextTop - top : nextBottom - bottom;
          scrollDistance = Math.max(bounds.bottom - bottom, Math.min(bounds.top - top, desired));
        }
      } else if (!nextLine && lastLineTop.current != null && playbackEvent.top > lastLineTop.current
        && hasAutoScrolled.current && matrix) {
        const previousTop = new DOMPoint(0, lastLineTop.current).matrixTransform(matrix).y;
        scrollDistance = Math.max(0, Math.min(bounds.top - previousTop, bounds.top - top));
      }
      if (scrollDistance == null && targetBottom - targetTop > bottom - top) {
        scrollDistance = (targetTop + targetBottom - top - bottom) / 2;
      } else if (targetTop < top) {
        scrollDistance ??= targetTop - top;
      } else if (targetBottom > bottom) {
        scrollDistance ??= targetBottom - bottom;
      }
      if (scrollDistance) {
        window.scrollBy({ top: scrollDistance, behavior });
        hasAutoScrolled.current = true;
      }
      lastScrolledLine.current = lineKey;
      lastLineTop.current = playbackEvent.top;
    }
    return () => cursor.remove();
  }, [playback, playbackEvent, showAbc]);

  useEffect(() => {
    try {
      setShowAbc(localStorage.getItem(viewStorageKey) === 'abc');
    } catch (cause) {
      console.warn('Unable to restore tune display preference:', cause);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const element = musicRef.current;
    setError(false);
    setVisualTune(null);

    import('abcjs')
      .then((abcjs) => {
        if (!cancelled && element) {
          const [tune] = abcjs.renderAbc(element, abc, {
            responsive: 'resize',
            selectTypes: false,
            tablature: [{ instrument: 'violin' }],
          });
          if (!tune) {
            throw new Error('Unable to parse the tune for display.');
          }
          const svg = element.querySelector('svg');
          if (!svg) {
            throw new Error('Unable to find the rendered sheet music.');
          }
          const { x, y, width, height } = svg.viewBox.baseVal;
          const bounds = svg.getBBox();
          const extraBottom = Math.max(0, bounds.y + bounds.height + minimumScorePadding - (y + height));
          if (extraBottom > 0) {
            const paddedHeight = height + extraBottom;
            svg.setAttribute('viewBox', `${x} ${y} ${width} ${paddedHeight}`);
            element.style.paddingBottom = `${paddedHeight / width * 100}%`;
          }
          setVisualTune(tune);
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
  }, [abc]);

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
        <TunePlayer abc={abc} visualTune={visualTune} onPlaybackEvent={handlePlaybackEvent} onPlaybackStop={handlePlaybackStop} />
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
      <div ref={scrollRef} className={`${styles.scroll} ${showAbc ? styles.hiddenScore : ''}`} aria-hidden={showAbc}>
        <div className={styles.music}>
          <div ref={musicRef} />
        </div>
      </div>
      {showAbc && <pre className={styles.abc}><code ref={abcRef}>{renderAbc(abc, playbackEvent)}</code></pre>}
      <br />
      <p>
        {showAbc
          ? <a href={downloadUrl} download>Download ABC</a>
          : <button type='button' className={`clean-btn ${styles.downloadButton}`} onClick={handleDownloadPdf} aria-disabled={preparingDownload}>Download PDF</button>}
      </p>
      {downloadError && !showAbc && <p role='alert'>{downloadError}</p>}
    </>
  );
}
