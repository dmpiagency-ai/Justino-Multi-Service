import { useEffect, useRef, useState } from 'react';
import { MEDIA_CHAPTERS, type ChapterId } from '../data/chapters';

interface ProgressRailProps {
  activeIndex: number;
  isEditorialActive?: boolean;
  isHidden?: boolean;
  onSelectChapter: (chapterId: ChapterId) => void;
}

/**
 * Fixed right-edge vertical progress indicator strictly scoped to the 5 video hero chapters (01–05).
 * Reveals the numeric counter (01 / 05 .. 05 / 05) smoothly alongside each active bar
 * while scrolling, then hides once leaving the video showcase into text sections.
 */
export function ProgressRail({
  activeIndex,
  isEditorialActive = false,
  isHidden = false,
  onSelectChapter,
}: ProgressRailProps) {
  const totalFormatted = String(MEDIA_CHAPTERS.length).padStart(2, '0');
  const [isScrolling, setIsScrolling] = useState(false);
  const isScrollingRef = useRef(false);
  const isHiddenRef = useRef(isHidden);
  isHiddenRef.current = isHidden;
  const lastExtendAtRef = useRef(0);
  const hideTimerRef = useRef<number | null>(null);
  const prevIndexRef = useRef<number>(activeIndex);

  const revealCounterBriefly = (force = false) => {
    if (isHiddenRef.current && !force) return;
    const now = performance.now();
    if (!isScrollingRef.current) {
      isScrollingRef.current = true;
      setIsScrolling(true);
    } else if (!force && now - lastExtendAtRef.current < 180) {
      // Avoid clearing & reallocating timers 240x/sec during 120Hz mobile touch drags
      return;
    }
    lastExtendAtRef.current = now;
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      isScrollingRef.current = false;
      setIsScrolling(false);
      hideTimerRef.current = null;
    }, 950);
  };

  useEffect(() => {
    const onScrollActivity = () => {
      revealCounterBriefly();
    };

    window.addEventListener('scroll', onScrollActivity, { passive: true });
    window.addEventListener('wheel', onScrollActivity, { passive: true });
    window.addEventListener('touchmove', onScrollActivity, { passive: true });

    return () => {
      window.removeEventListener('scroll', onScrollActivity);
      window.removeEventListener('wheel', onScrollActivity);
      window.removeEventListener('touchmove', onScrollActivity);
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
    };
  }, []);

  // Also trigger the reveal animation whenever the active chapter changes
  useEffect(() => {
    if (prevIndexRef.current !== activeIndex) {
      prevIndexRef.current = activeIndex;
      revealCounterBriefly();
    }
  }, [activeIndex]);

  const showScrollCounter = isScrolling && !isEditorialActive && !isHidden;

  return (
    <nav
      aria-label="Navegação por capítulos"
      aria-hidden={isHidden}
      data-testid="progress-rail"
      data-hidden={isHidden ? 'true' : 'false'}
      data-scroll-counter={showScrollCounter ? 'visible' : 'hidden'}
      className={`fixed right-3 sm:right-5 md:right-8 top-1/2 -translate-y-1/2 z-30 flex flex-col items-end h-[38vh] min-h-[200px] max-h-[360px] gap-1.5 transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
        isHidden
          ? 'opacity-0 translate-x-3 pointer-events-none'
          : isEditorialActive
            ? 'opacity-35 hover:opacity-100 translate-x-0'
            : 'opacity-100 translate-x-0'
      }`}
    >
      {MEDIA_CHAPTERS.map((chapter, idx) => {
        const isActive = idx === activeIndex && !isEditorialActive;
        const isPast = idx < activeIndex && !isEditorialActive;
        const isMediaActive = isActive;
        const labelText = chapter.title;
        const counterVisible = isActive && showScrollCounter;

        return (
          <div
            key={chapter.id}
            className="relative flex-1 flex items-center justify-end"
          >
            <button
              type="button"
              tabIndex={isHidden ? -1 : 0}
              onClick={() => onSelectChapter(chapter.id)}
              aria-label={`Ir para capítulo ${chapter.index}: ${labelText}`}
              aria-current={isActive ? 'step' : undefined}
              className="group relative h-full min-w-[44px] pl-6 pr-3 -mr-3 flex items-center justify-end cursor-pointer focus-ivory"
            >
              {/* Scroll-animated numeric indicator (01 / 06) emerging right next to each active bar */}
              <span
                aria-hidden="true"
                data-testid={isActive ? 'progress-counter' : undefined}
                data-visible={counterVisible ? 'true' : 'false'}
                className={`pointer-events-none absolute right-5 sm:right-6 top-1/2 -translate-y-1/2 font-display text-[11px] sm:text-[11.5px] font-semibold tracking-[0.06em] whitespace-nowrap select-none tabular-nums drop-shadow-[0_1px_6px_rgba(13,14,16,0.9)] transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] will-change-transform lg:group-hover:opacity-0 ${
                  counterVisible
                    ? 'opacity-100 translate-x-0 scale-100'
                    : 'opacity-0 translate-x-2.5 scale-95'
                }`}
              >
                <span className="text-ivory">{chapter.index}</span>
                <span className="text-stone/70"> / {totalFormatted}</span>
              </span>

              {/* Quiet desktop hover chapter label */}
              <span
                aria-hidden="true"
                className={`pointer-events-none hidden lg:inline-block absolute right-6 top-1/2 -translate-y-1/2 font-sans text-[12px] font-medium whitespace-nowrap opacity-0 translate-x-1.5 group-hover:opacity-100 group-hover:translate-x-0 transition-[opacity,transform,color] duration-200 ${
                  isEditorialActive ? 'text-[#0D0E10]/90' : 'text-ivory/90'
                }`}
              >
                {labelText}
              </span>

              <span
                className={`relative block h-full rounded-full overflow-hidden transition-colors duration-300 ${
                  isEditorialActive
                    ? 'w-[1px] bg-[#0D0E10]/25 group-hover:bg-[#0D0E10]/70'
                    : isActive
                      ? 'w-[2px] bg-ivory/25'
                      : isPast
                        ? 'w-[1px] bg-ivory/45 group-hover:bg-ivory/75'
                        : 'w-[1px] bg-ivory/20 group-hover:bg-ivory/55'
                }`}
              >
                {isMediaActive ? (
                  <span
                    aria-hidden="true"
                    style={{
                      transform: 'scaleY(var(--active-chapter-progress, 0.15))',
                      transformOrigin: 'top center',
                    }}
                    className="block w-full h-full bg-ivory will-change-transform"
                  />
                ) : isActive ? (
                  <span aria-hidden="true" className="block w-full h-full bg-ivory" />
                ) : null}
              </span>
            </button>
          </div>
        );
      })}
    </nav>
  );
}
