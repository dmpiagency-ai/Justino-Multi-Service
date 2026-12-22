import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ArrowDown, ArrowUpRight, ChevronRight, RotateCcw } from 'lucide-react';
import { MEDIA_CHAPTERS, type MediaChapterConfig, type MediaChapterId } from '../data/chapters';
import { resolveMediaAssetUrl } from '../config/media';
import { resolveChapterCtaUrl } from '../utils/scrolly';
import { ScrubHeroVideo } from './ScrubHeroVideo';
import {
  MOBILE_END_HOLD_MS,
  MOBILE_HERO_SLIDES,
  clampSlideIndex,
  computeSlideIndexFromScroll,
  computeSwipeParallax,
  computeVideoProgress,
  readConnectionSaveData,
  resolveSlideVideoLoadState,
  resolveVideoDurationSec,
  shouldPlaySlideVideo,
  shouldTriggerOneShotAutoAdvance,
} from '../utils/mobileShowcase';

export interface MobileHeroShowcaseHandle {
  selectSlide: (index: number, options?: { instant?: boolean }) => void;
}

interface MobileHeroShowcaseProps {
  vipUrl: string;
  reducedMotion: boolean;
  onActiveChapterChange?: (chapterIndex: number) => void;
  onScrollToSection: (targetId: string) => void;
}

const CHAPTER_TAGLINE_EMPHASIS: Record<MediaChapterId, string> = {
  smartphones: 'preço imperdível',
  viaturas: 'documentação em dia',
  gaming: 'diversão sem limites',
  'casa-tech': 'ecrã de cinema',
  imoveis: 'sem gastar demais',
};

function renderCleanSansTagline(chapter: MediaChapterConfig) {
  const phrase = CHAPTER_TAGLINE_EMPHASIS[chapter.id];
  const idx = chapter.tagline.indexOf(phrase);
  if (idx === -1) return chapter.tagline;
  const before = chapter.tagline.slice(0, idx);
  const after = chapter.tagline.slice(idx + phrase.length);
  return (
    <>
      {before}
      <span className="font-medium text-[#F8F8F6]">{phrase}</span>
      {after}
    </>
  );
}

export const MobileHeroShowcase = forwardRef<
  MobileHeroShowcaseHandle,
  MobileHeroShowcaseProps
>(function MobileHeroShowcase(
  { vipUrl, reducedMotion, onActiveChapterChange, onScrollToSection },
  ref
) {
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [isHeroInView, setIsHeroInView] = useState<boolean>(true);
  const [isTabHidden, setIsTabHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.hidden : false
  );
  const [saveData, setSaveData] = useState<boolean>(readConnectionSaveData);
  const [hasUserInteracted, setHasUserInteracted] = useState<boolean>(false);
  const [readyVideos, setReadyVideos] = useState<Record<number, boolean>>({});
  const [failedVideos, setFailedVideos] = useState<Record<number, boolean>>({});
  const [endedSlides, setEndedSlides] = useState<Record<number, boolean>>({});
  const [autoplayBlocked, setAutoplayBlocked] = useState<Record<number, boolean>>({});
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [showCounter, setShowCounter] = useState<boolean>(true);

  const sectionRef = useRef<HTMLElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<Array<HTMLElement | null>>([]);
  const videoRefs = useRef<Array<HTMLVideoElement | null>>([]);
  const barFillRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const mediaParallaxRefs = useRef<Array<HTMLDivElement | null>>([]);
  const copyParallaxRefs = useRef<Array<HTMLDivElement | null>>([]);
  const diagLine1Ref = useRef<HTMLDivElement | null>(null);
  const diagLine2Ref = useRef<HTMLDivElement | null>(null);
  const diagLine3Ref = useRef<HTMLDivElement | null>(null);

  const activeIndexRef = useRef<number>(0);
  activeIndexRef.current = activeIndex;
  const isHeroInViewRef = useRef<boolean>(isHeroInView);
  isHeroInViewRef.current = isHeroInView;
  const isTabHiddenRef = useRef<boolean>(isTabHidden);
  isTabHiddenRef.current = isTabHidden;
  const reducedMotionRef = useRef<boolean>(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  const saveDataRef = useRef<boolean>(saveData);
  saveDataRef.current = saveData;
  const hasUserInteractedRef = useRef<boolean>(hasUserInteracted);
  hasUserInteractedRef.current = hasUserInteracted;
  const failedVideosRef = useRef<Record<number, boolean>>(failedVideos);
  failedVideosRef.current = failedVideos;
  const endedSlidesRef = useRef<Record<number, boolean>>(endedSlides);
  endedSlidesRef.current = endedSlides;
  const autoplayBlockedRef = useRef<Record<number, boolean>>(autoplayBlocked);
  autoplayBlockedRef.current = autoplayBlocked;

  const autoAdvanceTimerRef = useRef<number | null>(null);
  const counterTimerRef = useRef<number | null>(null);
  const counterVisibleRef = useRef<boolean>(true);
  const lastCounterExtendRef = useRef<number>(0);
  const progressRafRef = useRef<number>(0);

  const isScrubEnabled = useMemo(() => {
    if (typeof window === 'undefined') return true;
    return new URLSearchParams(window.location.search).get('scrub') !== '0';
  }, []);
  const isScrubActiveOnHero1 = isScrubEnabled;

  const allowVideo = !saveData && !reducedMotion;

  const clearAutoAdvanceTimer = useCallback(() => {
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
  }, []);

  const stopProgressLoop = useCallback(() => {
    if (progressRafRef.current !== 0) {
      window.cancelAnimationFrame(progressRafRef.current);
      progressRafRef.current = 0;
    }
  }, []);

  const revealCounterBriefly = useCallback((durationMs = 1100, force = false) => {
    const now = performance.now();
    if (!counterVisibleRef.current) {
      counterVisibleRef.current = true;
      setShowCounter(true);
    } else if (!force && now - lastCounterExtendRef.current < 180) {
      return;
    }
    lastCounterExtendRef.current = now;
    if (counterTimerRef.current !== null) {
      window.clearTimeout(counterTimerRef.current);
    }
    counterTimerRef.current = window.setTimeout(() => {
      counterVisibleRef.current = false;
      setShowCounter(false);
      counterTimerRef.current = null;
    }, durationMs);
  }, []);

  const writeBarScale = useCallback((idx: number, scaleY: number) => {
    const bar = barFillRefs.current[idx];
    if (!bar) return;
    const clamped = Math.max(0, Math.min(1, scaleY));
    bar.style.transform = `scaleY(${clamped})`;
  }, []);

  const startProgressLoop = useCallback(
    (idx: number) => {
      stopProgressLoop();

      const step = () => {
        progressRafRef.current = 0;
        const activeIdx = activeIndexRef.current;
        if (
          activeIdx !== idx ||
          !isHeroInViewRef.current ||
          isTabHiddenRef.current ||
          reducedMotionRef.current ||
          saveDataRef.current ||
          endedSlidesRef.current[idx] ||
          failedVideosRef.current[idx] ||
          autoplayBlockedRef.current[idx]
        ) {
          return;
        }

        const video = videoRefs.current[idx];
        if (!video) return;

        if (video.ended) {
          writeBarScale(idx, 1);
          return;
        }

        if (video.paused) {
          return;
        }

        const duration = resolveVideoDurationSec(video.duration, idx);
        const progress = computeVideoProgress(video.currentTime, duration);
        writeBarScale(idx, progress);

        progressRafRef.current = window.requestAnimationFrame(step);
      };

      progressRafRef.current = window.requestAnimationFrame(step);
    },
    [stopProgressLoop, writeBarScale]
  );

  const markUserInteracted = useCallback(() => {
    clearAutoAdvanceTimer();
    if (!hasUserInteractedRef.current) {
      hasUserInteractedRef.current = true;
      setHasUserInteracted(true);
    }
  }, [clearAutoAdvanceTimer]);

  const markVideoReady = useCallback((idx: number) => {
    setReadyVideos((prev) => (prev[idx] ? prev : { ...prev, [idx]: true }));
  }, []);

  const markVideoFailed = useCallback(
    (idx: number) => {
      if (activeIndexRef.current === idx) {
        stopProgressLoop();
      }
      setFailedVideos((prev) => (prev[idx] ? prev : { ...prev, [idx]: true }));
      setReadyVideos((prev) => (prev[idx] ? { ...prev, [idx]: false } : prev));
      writeBarScale(idx, idx === activeIndexRef.current ? 1 : 0);
    },
    [stopProgressLoop, writeBarScale]
  );

  const markSlideEnded = useCallback((idx: number, ended: boolean) => {
    if (Boolean(endedSlidesRef.current[idx]) === ended) return;
    endedSlidesRef.current = { ...endedSlidesRef.current, [idx]: ended };
    setEndedSlides((prev) => (Boolean(prev[idx]) === ended ? prev : { ...prev, [idx]: ended }));
  }, []);

  const resetSlidePlayback = useCallback(
    (idx: number) => {
      const video = videoRefs.current[idx];
      if (video) {
        if (!video.paused) {
          video.pause();
        }
        try {
          if (video.readyState >= 1 || video.currentTime > 0) {
            video.currentTime = 0;
          }
        } catch {
          // Ignore seek errors while metadata is still detached/loading
        }
      }
      markSlideEnded(idx, false);
      writeBarScale(idx, 0);
    },
    [markSlideEnded, writeBarScale]
  );

  const commitActiveIndex = useCallback(
    (nextIndex: number) => {
      const clamped = clampSlideIndex(nextIndex, MOBILE_HERO_SLIDES.length);
      if (activeIndexRef.current !== clamped) {
        clearAutoAdvanceTimer();
        stopProgressLoop();
        activeIndexRef.current = clamped;
        setActiveIndex(clamped);
        revealCounterBriefly(1150, true);
        onActiveChapterChange?.(clamped);
      }
    },
    [clearAutoAdvanceTimer, onActiveChapterChange, revealCounterBriefly, stopProgressLoop]
  );

  const scrollTrackToSlide = useCallback(
    (index: number, options?: { instant?: boolean }) => {
      const clamped = clampSlideIndex(index, MOBILE_HERO_SLIDES.length);
      commitActiveIndex(clamped);

      const track = trackRef.current;
      if (!track) return;
      const slideWidth = track.clientWidth;
      if (slideWidth <= 0) return;

      const behavior: ScrollBehavior =
        options?.instant || reducedMotionRef.current ? 'auto' : 'smooth';
      track.scrollTo({
        left: clamped * slideWidth,
        behavior,
      });
    },
    [commitActiveIndex]
  );

  const restartSlide = useCallback(
    (idx: number) => {
      clearAutoAdvanceTimer();
      stopProgressLoop();

      const video = videoRefs.current[idx];
      if (!video || !allowVideo || failedVideosRef.current[idx]) return;

      markSlideEnded(idx, false);
      setAutoplayBlocked((prev) => (prev[idx] ? { ...prev, [idx]: false } : prev));
      autoplayBlockedRef.current = { ...autoplayBlockedRef.current, [idx]: false };
      writeBarScale(idx, 0);

      try {
        video.currentTime = 0;
      } catch {
        // Ignore seek failure before media is seekable
      }

      video.muted = true;
      video.defaultMuted = true;
      const playPromise = video.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            if (activeIndexRef.current === idx && !endedSlidesRef.current[idx]) {
              startProgressLoop(idx);
            }
          })
          .catch(() => {
            autoplayBlockedRef.current = { ...autoplayBlockedRef.current, [idx]: true };
            setAutoplayBlocked((prev) => (prev[idx] ? prev : { ...prev, [idx]: true }));
            writeBarScale(idx, 1);
          });
      }
    },
    [allowVideo, clearAutoAdvanceTimer, markSlideEnded, startProgressLoop, stopProgressLoop, writeBarScale]
  );

  const handleNavSelectSlide = useCallback(
    (idx: number) => {
      markUserInteracted();
      if (idx === activeIndexRef.current && endedSlidesRef.current[idx]) {
        restartSlide(idx);
        return;
      }
      scrollTrackToSlide(idx);
    },
    [markUserInteracted, restartSlide, scrollTrackToSlide]
  );

  const handleVideoEnded = useCallback(
    (idx: number) => {
      if (activeIndexRef.current === idx) {
        stopProgressLoop();
      }
      writeBarScale(idx, 1);
      markSlideEnded(idx, true);

      if (
        idx === activeIndexRef.current &&
        shouldTriggerOneShotAutoAdvance({
          hasUserInteracted: hasUserInteractedRef.current,
          activeIndex: idx,
          totalSlides: MOBILE_HERO_SLIDES.length,
          isHeroInView: isHeroInViewRef.current,
          isTabHidden: isTabHiddenRef.current,
          prefersReducedMotion: reducedMotionRef.current,
        })
      ) {
        clearAutoAdvanceTimer();
        autoAdvanceTimerRef.current = window.setTimeout(() => {
          autoAdvanceTimerRef.current = null;
          if (
            activeIndexRef.current === idx &&
            shouldTriggerOneShotAutoAdvance({
              hasUserInteracted: hasUserInteractedRef.current,
              activeIndex: idx,
              totalSlides: MOBILE_HERO_SLIDES.length,
              isHeroInView: isHeroInViewRef.current,
              isTabHidden: isTabHiddenRef.current,
              prefersReducedMotion: reducedMotionRef.current,
            })
          ) {
            scrollTrackToSlide(idx + 1);
          }
        }, MOBILE_END_HOLD_MS);
      }
    },
    [clearAutoAdvanceTimer, markSlideEnded, scrollTrackToSlide, stopProgressLoop, writeBarScale]
  );

  const applyParallaxFrame = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const slideWidth = track.clientWidth;
    if (slideWidth <= 0) return;

    const scrollLeft = track.scrollLeft;
    const disableMotion = reducedMotionRef.current;

    for (let i = 0; i < MOBILE_HERO_SLIDES.length; i++) {
      const mediaEl = mediaParallaxRefs.current[i];
      const copyEl = copyParallaxRefs.current[i];

      // Strictly keep all title/subtext/CTA copy static (zero parallax, fade, or displacement)
      if (copyEl) {
        copyEl.style.transform = '';
        copyEl.style.opacity = '';
      }

      if (disableMotion) {
        if (mediaEl) mediaEl.style.transform = '';
        continue;
      }

      const distance = (i * slideWidth - scrollLeft) / slideWidth;
      const p = computeSwipeParallax(distance);
      const isAtRest = Math.abs(p.distance) <= 0.001;

      if (mediaEl) {
        mediaEl.style.transform = isAtRest
          ? 'translate3d(0, 0, 0) scale(1)'
          : `translate3d(${p.mediaTranslatePct.toFixed(3)}%, 0, 0) scale(${p.mediaScale.toFixed(4)})`;
      }
    }
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      selectSlide: (index: number, options?: { instant?: boolean }) => {
        markUserInteracted();
        scrollTrackToSlide(index, options);
      },
    }),
    [markUserInteracted, scrollTrackToSlide]
  );

  // Sync initial active chapter index with parent
  useEffect(() => {
    onActiveChapterChange?.(activeIndexRef.current);
  }, [onActiveChapterChange]);

  // Clear timers and rAF loops on unmount
  useEffect(() => {
    return () => {
      clearAutoAdvanceTimer();
      stopProgressLoop();
    };
  }, [clearAutoAdvanceTimer, stopProgressLoop]);

  // Pause video whenever the browser tab is backgrounded and resume on return
  useEffect(() => {
    const onVisibilityChange = () => {
      setIsTabHidden(document.hidden);
      if (document.hidden) {
        clearAutoAdvanceTimer();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [clearAutoAdvanceTimer]);

  // Any vertical page scroll past 40px counts as manual interaction and permanently stops auto-advance
  useEffect(() => {
    const onWindowScroll = () => {
      if (window.scrollY > 40) {
        markUserInteracted();
      }
    };
    window.addEventListener('scroll', onWindowScroll, { passive: true });
    return () => window.removeEventListener('scroll', onWindowScroll);
  }, [markUserInteracted]);

  // Respect Network Information API Data Saver (`navigator.connection.saveData`) dynamically
  useEffect(() => {
    const conn = (
      navigator as Navigator & {
        connection?: {
          saveData?: boolean;
          addEventListener?: (type: string, listener: () => void) => void;
          removeEventListener?: (type: string, listener: () => void) => void;
        };
      }
    ).connection;
    if (!conn || typeof conn.addEventListener !== 'function') return;

    const onConnectionChange = () => {
      setSaveData(Boolean(conn.saveData));
    };
    conn.addEventListener('change', onConnectionChange);
    return () => conn.removeEventListener?.('change', onConnectionChange);
  }, []);

  // Pause active video immediately when user scrolls down to Quem somos, resume on return to #inicio
  useEffect(() => {
    const section = sectionRef.current;
    if (!section || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        const inView = Boolean(entry?.isIntersecting);
        setIsHeroInView(inView);
        if (!inView) {
          clearAutoAdvanceTimer();
        }
      },
      { threshold: 0.25 }
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, [clearAutoAdvanceTimer]);

  // Sync activeIndex via IntersectionObserver (threshold: 0.6) on the horizontal snap rail
  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting || entry.intersectionRatio < 0.6) continue;
          const idxAttr = (entry.target as HTMLElement).dataset.slideIndex;
          if (idxAttr === undefined) continue;
          const parsed = Number.parseInt(idxAttr, 10);
          if (Number.isFinite(parsed)) {
            commitActiveIndex(parsed);
          }
        }
      },
      { root: track, threshold: 0.6 }
    );

    slideRefs.current.forEach((slideEl) => {
      if (slideEl) observer.observe(slideEl);
    });

    return () => observer.disconnect();
  }, [commitActiveIndex]);

  // Invisible off-screen reset: when a non-active slide fully leaves the horizontal track viewport,
  // reset currentTime = 0, progress bar = 0, and ended state so re-entry always plays fresh without
  // any visible backward jump mid-swipe.
  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) continue;
          const idxAttr = (entry.target as HTMLElement).dataset.slideIndex;
          if (idxAttr === undefined) continue;
          const parsed = Number.parseInt(idxAttr, 10);
          if (!Number.isFinite(parsed) || parsed === activeIndexRef.current) continue;
          resetSlidePlayback(parsed);
        }
      },
      { root: track, threshold: 0 }
    );

    slideRefs.current.forEach((slideEl) => {
      if (slideEl) observer.observe(slideEl);
    });

    return () => observer.disconnect();
  }, [isScrubActiveOnHero1, resetSlidePlayback]);

  // Single passive rAF scroll listener drives both activeIndex sync and 2.5D GPU swipe parallax
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    let rafId = 0;
    const onScroll = () => {
      revealCounterBriefly(1100);
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        const idx = computeSlideIndexFromScroll(
          track.scrollLeft,
          track.clientWidth,
          MOBILE_HERO_SLIDES.length
        );
        commitActiveIndex(idx);
        applyParallaxFrame();
      });
    };

    const onResize = () => {
      applyParallaxFrame();
    };

    applyParallaxFrame();
    track.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      track.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, [applyParallaxFrame, commitActiveIndex, revealCounterBriefly]);

  // Ensure reduced-motion toggles immediately clear/update inline parallax styles
  useEffect(() => {
    applyParallaxFrame();
  }, [reducedMotion, applyParallaxFrame]);

  // Briefly reveal the animated 01 / 05 counter on initial mount, then clear timers on unmount
  useEffect(() => {
    revealCounterBriefly(1400, true);
    return () => {
      if (counterTimerRef.current !== null) {
        window.clearTimeout(counterTimerRef.current);
        counterTimerRef.current = null;
      }
    };
  }, [revealCounterBriefly]);

  // Strict single-video one-shot playback controller:
  // - Active slide plays ONLY when in view, foreground tab, motion ok, saveData off, and not yet ended.
  // - Scrolling to Quem somos or hiding the tab pauses WITHOUT resetting currentTime so returning resumes smoothly.
  // - Ended active slide stays frozen sharply on its final frame with subtle .breathing-hold.
  // - Distant slides (>1 away) detach src and reset readiness & ended state.
  useEffect(() => {
    const staleReadyIndices: number[] = [];

    for (let i = 0; i < MOBILE_HERO_SLIDES.length; i++) {
      // Cena 1 uses ScrubHeroVideo (finger-controlled All-Intra MP4 Blob — no autoplay / auto-advance)
      if (i === 0 && isScrubActiveOnHero1) {
        if (activeIndex === 0) {
          clearAutoAdvanceTimer();
          stopProgressLoop();
        }
        continue;
      }

      const video = videoRefs.current[i];
      const loadState = resolveSlideVideoLoadState(i, activeIndex, { allowVideo });
      const isEnded = Boolean(endedSlidesRef.current[i]);
      const isFailed = Boolean(failedVideosRef.current[i]);
      const isBlocked = Boolean(autoplayBlockedRef.current[i]);

      if (!loadState.shouldAttachSrc) {
        if (video && !video.paused) {
          video.pause();
        }
        markSlideEnded(i, false);
        writeBarScale(i, 0);
        staleReadyIndices.push(i);
        continue;
      }

      if (!video) continue;

      const shouldPlay =
        shouldPlaySlideVideo({
          slideIndex: i,
          activeIndex,
          isHeroInView,
          isTabHidden,
          prefersReducedMotion: reducedMotion,
          saveData,
        }) &&
        !isFailed &&
        !isEnded &&
        !isBlocked;

      if (i === activeIndex) {
        if (!allowVideo || isFailed || isBlocked) {
          stopProgressLoop();
          if (!video.paused) {
            video.pause();
          }
          writeBarScale(i, 1);
          continue;
        }

        if (isEnded) {
          stopProgressLoop();
          if (!video.paused) {
            video.pause();
          }
          writeBarScale(i, 1);
          continue;
        }

        if (shouldPlay) {
          video.muted = true;
          video.defaultMuted = true;
          if (video.readyState >= 2) {
            markVideoReady(i);
          }
          const duration = resolveVideoDurationSec(video.duration, i);
          writeBarScale(i, computeVideoProgress(video.currentTime, duration));

          const playPromise = video.play();
          if (playPromise && typeof playPromise.then === 'function') {
            playPromise
              .then(() => {
                if (
                  activeIndexRef.current === i &&
                  isHeroInViewRef.current &&
                  !isTabHiddenRef.current &&
                  !endedSlidesRef.current[i]
                ) {
                  startProgressLoop(i);
                }
              })
              .catch(() => {
                // Autoplay blocked (e.g. Low Power Mode): clean WebP poster remains with static bar
                autoplayBlockedRef.current = { ...autoplayBlockedRef.current, [i]: true };
                setAutoplayBlocked((prev) => (prev[i] ? prev : { ...prev, [i]: true }));
                stopProgressLoop();
                writeBarScale(i, 1);
              });
          } else {
            startProgressLoop(i);
          }
        } else {
          // Temporarily paused (scrolled to Quem somos / background tab): keep currentTime intact
          stopProgressLoop();
          if (!video.paused) {
            video.pause();
          }
        }
      } else {
        // Non-active neighbor: pause immediately; keep final/0 bar cleanly synced
        if (!video.paused) {
          video.pause();
        }
        if (!isEnded && video.currentTime === 0) {
          writeBarScale(i, 0);
        }
      }
    }

    if (staleReadyIndices.length > 0) {
      setReadyVideos((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const idx of staleReadyIndices) {
          if (next[idx]) {
            next[idx] = false;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
  }, [
    activeIndex,
    allowVideo,
    clearAutoAdvanceTimer,
    isScrubActiveOnHero1,
    isHeroInView,
    isTabHidden,
    reducedMotion,
    saveData,
    markSlideEnded,
    markVideoReady,
    startProgressLoop,
    stopProgressLoop,
    writeBarScale,
  ]);

  const activeSlide = MOBILE_HERO_SLIDES[activeIndex] ?? MOBILE_HERO_SLIDES[0];

  return (
    <section
      id="inicio"
      ref={sectionRef}
      aria-label="Vitrine de destaques"
      data-testid="mobile-hero-showcase"
      data-active-chapter={activeSlide.id}
      data-active-index={activeIndex}
      data-hero-in-view={isHeroInView ? 'true' : 'false'}
      data-save-data={saveData ? 'true' : 'false'}
      data-has-interacted={hasUserInteracted ? 'true' : 'false'}
      data-video-ended={endedSlides[activeIndex] ? 'true' : 'false'}
      data-scrub-hero-mode={isScrubActiveOnHero1 ? 'on' : 'off'}
      className="relative z-10 w-full h-[100svh] bg-[#0D0E10] overflow-x-clip select-none"
    >
      {/* Vertical Progress Rail hidden below 1024px (mobile/tablet) */}
      <nav
        aria-label="Navegação por capítulos"
        data-testid="mobile-progress-rail"
        data-scroll-counter={showCounter && isHeroInView ? 'visible' : 'hidden'}
        className="hidden lg:flex absolute right-3 sm:right-5 top-1/2 -translate-y-1/2 z-30 flex-col items-end h-[38vh] min-h-[200px] max-h-[360px] gap-1.5"
      >
        {MOBILE_HERO_SLIDES.map((slide, idx) => {
          const isActive = idx === activeIndex;
          const isPast = idx < activeIndex;
          const isEnded = Boolean(endedSlides[idx]);
          const isScrubBar = idx === 0 && isScrubActiveOnHero1;
          const isStaticBar =
            !allowVideo || Boolean(failedVideos[idx]) || Boolean(autoplayBlocked[idx]);
          const initialScale = isActive
            ? isScrubBar
              ? 0
              : isStaticBar || isEnded
                ? 1
                : 0
            : 0;
          const counterVisible = isActive && showCounter && isHeroInView;
          const totalFormatted = String(MOBILE_HERO_SLIDES.length).padStart(2, '0');

          return (
            <div
              key={`rail-item-${slide.id}`}
              className="relative flex-1 flex items-center justify-end"
            >
              <button
                type="button"
                aria-label={
                  isActive && isEnded
                    ? `Rever capítulo ${slide.index}: ${slide.shortLabel}`
                    : `Ir para capítulo ${slide.index}: ${slide.shortLabel}`
                }
                aria-current={isActive ? 'step' : undefined}
                data-testid={`mobile-story-bar-${slide.id}`}
                onClick={() => handleNavSelectSlide(idx)}
                className="group relative h-full min-w-[44px] pl-6 pr-3 -mr-3 flex items-center justify-end cursor-pointer focus-ivory"
              >
                {/* Animated numeric indicator (01 / 05) emerging beside the active vertical segment */}
                <span
                  aria-hidden="true"
                  data-testid={isActive ? 'mobile-progress-counter' : undefined}
                  data-visible={counterVisible ? 'true' : 'false'}
                  className={`pointer-events-none absolute right-5 sm:right-6 top-1/2 -translate-y-1/2 font-display text-[11px] sm:text-[11.5px] font-semibold tracking-[0.06em] whitespace-nowrap select-none tabular-nums drop-shadow-[0_1px_6px_rgba(13,14,16,0.9)] transition-[opacity,transform] duration-250 ease-[cubic-bezier(0.16,1,0.3,1)] will-change-transform ${
                    counterVisible
                      ? 'opacity-100 translate-x-0 scale-100'
                      : 'opacity-0 translate-x-2.5 scale-95'
                  }`}
                >
                  <span className="text-ivory">{slide.index}</span>
                  <span className="text-stone/70"> / {totalFormatted}</span>
                </span>

                <span
                  className={`relative block h-full rounded-full overflow-hidden transition-colors duration-300 ${
                    isActive
                      ? 'w-[2px] bg-ivory/25'
                      : isPast
                        ? 'w-[1px] bg-ivory/45'
                        : 'w-[1px] bg-ivory/20'
                  }`}
                >
                  <span
                    ref={(el) => {
                      barFillRefs.current[idx] = el;
                    }}
                    aria-hidden="true"
                    data-testid={`mobile-story-fill-${slide.id}`}
                    style={{
                      transform: `scaleY(${initialScale})`,
                      transformOrigin: 'top center',
                    }}
                    className={`block w-full h-full bg-ivory will-change-transform ${
                      isActive ? 'opacity-100' : 'opacity-0'
                    }`}
                  />
                </span>
              </button>
            </div>
          );
        })}
      </nav>

      {/* Temporary diagnostic badge on Cena 1 (top-left below TopBar) */}
      {isScrubActiveOnHero1 && activeIndex === 0 ? (
        <div
          data-testid="scrub-diag-badge"
          aria-hidden="true"
          className="absolute lg:hidden top-[calc(env(safe-area-inset-top)+74px)] left-3 text-[10px] leading-[1.35] font-mono bg-black/80 text-white px-2 py-1 pointer-events-none z-50 rounded-sm tabular-nums"
        >
          <div ref={diagLine1Ref}>src:http rs:0 err:ok sd:0 rm:0</div>
          <div ref={diagLine2Ref}>t:0.00/4.00 seek:0</div>
          <div ref={diagLine3Ref}>primed:0 axis:- dx:0px cancels:0</div>
        </div>
      ) : null}

      {/* Native 60/120Hz Horizontal Snap Track — zero preventDefault, vertical scroll passes straight through */}
      <div
        ref={trackRef}
        data-testid="mobile-hero-track"
        onTouchStart={markUserInteracted}
        onPointerDown={markUserInteracted}
        onWheel={(e) => {
          if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 0) {
            markUserInteracted();
          }
        }}
        className="flex w-full h-full overflow-x-auto overflow-y-hidden snap-x snap-mandatory overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden touch-pan-x touch-pan-y"
      >
        {MOBILE_HERO_SLIDES.map((slide, idx) => {
          const chapter = MEDIA_CHAPTERS[slide.chapterIndex] ?? MEDIA_CHAPTERS[0];
          const ctaUrl = resolveChapterCtaUrl(chapter, vipUrl);
          const posterUrl = resolveMediaAssetUrl(slide.imagePath);
          const videoUrl = chapter.mobileVideoUrl;
          const isScrubSlide = idx === 0 && isScrubActiveOnHero1;
          const loadState = resolveSlideVideoLoadState(idx, activeIndex, {
            allowVideo: !isScrubSlide && allowVideo && Boolean(videoUrl),
          });
          const isVideoReady = Boolean(readyVideos[idx]);
          const isVideoFailed = Boolean(failedVideos[idx]);
          const isBlocked = Boolean(autoplayBlocked[idx]);
          const isEnded = Boolean(endedSlides[idx]);
          const isActive = idx === activeIndex;
          const isVideoVisible =
            !isScrubSlide && loadState.shouldAttachSrc && isVideoReady && !isVideoFailed && allowVideo;
          const isBreathing =
            !isScrubSlide &&
            isActive &&
            isEnded &&
            isVideoVisible &&
            isHeroInView &&
            !isTabHidden &&
            !reducedMotion;
          const canShowReplay =
            !isScrubSlide &&
            isActive &&
            isEnded &&
            isVideoVisible &&
            allowVideo &&
            !isVideoFailed &&
            !isBlocked;
          const isFinalCtaHighlighted = idx === MOBILE_HERO_SLIDES.length - 1 && isEnded;
          const isImageFailed = Boolean(failedImages[slide.id]);
          const nextSlide = MOBILE_HERO_SLIDES[idx + 1] ?? null;

          return (
            <article
              key={slide.id}
              id={`mobile-slide-${slide.id}`}
              ref={(el) => {
                slideRefs.current[idx] = el;
              }}
              data-slide-index={idx}
              data-testid={`mobile-slide-${slide.id}`}
              aria-label={`${slide.index} ${chapter.title}`}
              className="w-full h-full shrink-0 snap-center snap-always relative overflow-hidden bg-[#0D0E10]"
            >
              {/* Outer 2.5D GPU Parallax Layer (inline transform only — zero black lateral edges) */}
              <div
                ref={(el) => {
                  mediaParallaxRefs.current[idx] = el;
                }}
                data-testid={`mobile-parallax-media-${slide.id}`}
                className="absolute inset-0 will-change-transform"
              >
                {/* Inner Breathing-Hold Layer (CSS keyframes on ended frame — separated from parallax) */}
                <div
                  data-breathing={isBreathing ? 'true' : 'false'}
                  className={`absolute inset-0 ${isBreathing ? 'breathing-hold' : ''}`}
                >
                  {/* Vertical Framing Lift Layer (exact MOBILE_PORTRAIT_FRAMING lift from ContinuousShowcase.tsx) */}
                  <div
                    data-testid={`mobile-lift-layer-${slide.id}`}
                    data-lift-pct={slide.liftPct}
                    style={{ transform: `translate3d(0, ${slide.liftPct}%, 0)` }}
                    className="absolute inset-0"
                  >
                    {isScrubSlide ? (
                      <ScrubHeroVideo
                        videoSrc={resolveMediaAssetUrl('/videos/01-smartphones-scrub.mp4')}
                        posterSrc={posterUrl}
                        alt={slide.imageAlt}
                        objectPositionClass={slide.objectPositionClass}
                        reducedMotion={reducedMotion}
                        saveData={saveData}
                        onProgressChange={(p) => writeBarScale(0, p)}
                        onDiagChange={(l1, l2, l3) => {
                          if (diagLine1Ref.current) diagLine1Ref.current.textContent = l1;
                          if (diagLine2Ref.current) diagLine2Ref.current.textContent = l2;
                          if (diagLine3Ref.current) diagLine3Ref.current.textContent = l3;
                        }}
                        className="absolute inset-0 w-full h-full"
                      />
                    ) : (
                      <>
                        {/* Permanent Crisp WebP Poster Layer (instant paint + anti-black-flash & Save-Data fallback) */}
                        {!isImageFailed ? (
                          <img
                            src={posterUrl}
                            alt={slide.imageAlt}
                            referrerPolicy="no-referrer"
                            decoding="async"
                            loading={idx <= 1 ? 'eager' : 'lazy'}
                            fetchPriority={idx === 0 ? 'high' : undefined}
                            draggable={false}
                            onError={() =>
                              setFailedImages((prev) =>
                                prev[slide.id] ? prev : { ...prev, [slide.id]: true }
                              )
                            }
                            className={`absolute inset-0 w-full h-full object-cover ${slide.objectPositionClass} pointer-events-none`}
                          />
                        ) : (
                          <div
                            aria-hidden="true"
                            className="absolute inset-0 bg-[radial-gradient(ellipse_75%_55%_at_50%_42%,#1E2026_0%,#0D0E10_76%)]"
                          />
                        )}

                        {/* One-Shot Cloudinary H.264 Video Layer (no loop — attached strictly within +/-1 of activeIndex) */}
                        <video
                          ref={(el) => {
                            videoRefs.current[idx] = el;
                          }}
                          src={loadState.shouldAttachSrc ? videoUrl : undefined}
                          preload={loadState.preload}
                          muted
                          playsInline
                          disablePictureInPicture
                          disableRemotePlayback
                          aria-hidden="true"
                          data-testid={`mobile-video-${slide.id}`}
                          data-video-ready={isVideoReady ? 'true' : 'false'}
                          data-video-ended={isEnded ? 'true' : 'false'}
                          data-video-preload={loadState.preload}
                          onLoadedData={(e) => {
                            if (e.currentTarget.readyState >= 2) {
                              markVideoReady(idx);
                            }
                          }}
                          onPlaying={() => {
                            markVideoReady(idx);
                            if (
                              activeIndexRef.current === idx &&
                              isHeroInViewRef.current &&
                              !isTabHiddenRef.current &&
                              !endedSlidesRef.current[idx]
                            ) {
                              startProgressLoop(idx);
                            }
                          }}
                          onEnded={() => handleVideoEnded(idx)}
                          onError={() => {
                            if (loadState.shouldAttachSrc) {
                              markVideoFailed(idx);
                            }
                          }}
                          className={`absolute inset-0 w-full h-full object-cover ${slide.objectPositionClass} pointer-events-none transition-opacity duration-300 ease-out ${
                            isVideoVisible ? 'opacity-100' : 'opacity-0'
                          }`}
                        />
                      </>
                    )}

                    {/* Seamless Bottom Feather melting lifted media edge directly into #0D0E10 floor */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-0 inset-x-0 h-[18%] bg-gradient-to-t from-[#0D0E10] via-[#0D0E10]/72 to-transparent"
                    />
                  </div>
                </div>
              </div>

              {/* Fixed Top Legibility Scrim (protects TopBar + story bars + masks studio ceiling on 02 Viaturas) */}
              <div
                aria-hidden="true"
                className={
                  slide.needsStrongTopScrim
                    ? 'pointer-events-none absolute top-0 inset-x-0 z-10 h-[38%] bg-gradient-to-b from-[#0D0E10] from-20% via-[#0D0E10]/94 via-52% to-transparent'
                    : 'pointer-events-none absolute top-0 inset-x-0 z-10 h-[30%] bg-gradient-to-b from-[#0D0E10]/95 via-[#0D0E10]/55 to-transparent'
                }
              />

              {/* Fixed Bottom Contrast Scrim (zero backdrop-blur over video) */}
              <div
                aria-hidden="true"
                className={
                  slide.isCompactBody
                    ? 'pointer-events-none absolute bottom-0 inset-x-0 z-10 h-[46%] bg-gradient-to-t from-[#0D0E10] via-[#0D0E10]/88 via-45% to-transparent'
                    : 'pointer-events-none absolute bottom-0 inset-x-0 z-10 h-[52%] bg-gradient-to-t from-[#0D0E10] via-[#0D0E10]/85 via-42% to-transparent'
                }
              />

              {/* Discreet Rever Icon Button (fades in smoothly via opacity strictly when slide clip ended) */}
              <button
                type="button"
                data-testid={`mobile-replay-${slide.id}`}
                aria-label={`Rever animação de ${slide.shortLabel}`}
                title="Rever"
                tabIndex={canShowReplay ? 0 : -1}
                aria-hidden={!canShowReplay}
                onClick={() => {
                  if (!canShowReplay) return;
                  markUserInteracted();
                  restartSlide(idx);
                }}
                className={`absolute top-[calc(env(safe-area-inset-top)+78px)] right-4 sm:right-6 z-30 w-10 h-10 rounded-full bg-[#0D0E10]/72 border border-white/20 text-[#F8F8F6] active:bg-[#1E2026] inline-flex items-center justify-center touch-press focus-ivory cursor-pointer transition-opacity duration-300 ${
                  canShowReplay
                    ? 'opacity-100'
                    : 'opacity-0 pointer-events-none'
                }`}
              >
                <RotateCcw
                  className="w-4 h-4"
                  strokeWidth={1.85}
                  aria-hidden="true"
                />
              </button>

              {/* Editorial Copy + Primary Circular Arrow CTA + Discreet Swipe / Downward Cue */}
              <div className="pointer-events-none relative z-20 w-full h-full flex flex-col justify-end px-5 sm:px-8 pb-[max(3.75rem,calc(env(safe-area-inset-bottom)+2.75rem))] box-border">
                <div
                  ref={(el) => {
                    copyParallaxRefs.current[idx] = el;
                  }}
                  data-testid={`mobile-parallax-copy-${slide.id}`}
                  className="max-w-lg"
                >
                  <div className="pr-4 sm:pr-10">
                    <div className="flex items-end justify-between gap-3">
                      <h2
                        style={{ textWrap: 'balance' }}
                        className="font-display font-bold uppercase text-[clamp(1.85rem,7.8vw,2.65rem)] leading-[1.06] tracking-[0.065em] text-ivory antialiased"
                      >
                        <span>{chapter.title}</span>
                        <span className="text-[#D91B7A] tracking-normal">.</span>
                      </h2>

                      {nextSlide ? (
                        <button
                          type="button"
                          onClick={() => {
                            markUserInteracted();
                            scrollTrackToSlide(idx + 1);
                          }}
                          aria-label={`Próxima categoria: ${nextSlide.shortLabel}`}
                          className="pointer-events-auto min-h-[36px] -mb-0.5 pl-2 inline-flex items-center gap-0.5 font-sans text-[12px] font-normal text-[#A1A6B3]/85 active:text-[#F8F8F6] whitespace-nowrap shrink-0 touch-press focus-ivory cursor-pointer"
                        >
                          <span>Deslize</span>
                          <ChevronRight
                            className="w-3.5 h-3.5 text-[#A1A6B3]"
                            strokeWidth={1.75}
                            aria-hidden="true"
                          />
                        </button>
                      ) : null}
                    </div>

                    <p
                      className={
                        chapter.id === 'imoveis'
                          ? 'mt-2 font-sans text-[14px] sm:text-[15px] leading-[1.42] tracking-[0.005em] font-normal text-[#A1A6B3] max-w-[36ch] [text-wrap:pretty] antialiased'
                          : 'mt-2 font-sans text-[15px] leading-[1.48] tracking-[0.005em] font-normal text-[#A1A6B3] max-w-[34ch] [text-wrap:pretty] antialiased'
                      }
                    >
                      {renderCleanSansTagline(chapter)}
                    </p>
                  </div>

                  <div className="mt-3 sm:mt-4 w-full flex items-center justify-between gap-3 pr-2 sm:pr-8">
                    <button
                      type="button"
                      data-testid={`mobile-scroll-down-${slide.id}`}
                      onClick={() => {
                        markUserInteracted();
                        onScrollToSection('presenca');
                      }}
                      className="pointer-events-auto min-h-[44px] pr-2 inline-flex items-center gap-1.5 font-sans text-[12.5px] font-normal text-[#A1A6B3] active:text-[#F8F8F6] whitespace-nowrap shrink-0 touch-press focus-ivory cursor-pointer"
                    >
                      <span>Quem somos</span>
                      <ArrowDown
                        className="w-3.5 h-3.5 text-[#A1A6B3]"
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                    </button>

                    <a
                      href={ctaUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={chapter.inquiryLabel}
                      data-testid={`mobile-cta-${slide.id}`}
                      data-cta-target={chapter.ctaTarget}
                      data-cta-style={chapter.ctaStyle}
                      className={
                        chapter.ctaStyle === 'icon'
                          ? `pointer-events-auto group btn-glass w-12 h-12 rounded-full inline-flex items-center justify-center text-ivory shrink-0 focus-ivory transition-[border-color,background-color,box-shadow] duration-300 ${
                              isFinalCtaHighlighted
                                ? 'border-white/55 shadow-[0_0_24px_rgba(247,244,239,0.22)]'
                                : ''
                            }`
                          : 'pointer-events-auto group btn-glass min-h-[46px] pl-5 pr-4 rounded-full inline-flex items-center justify-center gap-2 font-sans text-[14px] font-medium text-ivory whitespace-nowrap shrink-0 focus-ivory'
                      }
                    >
                      {chapter.ctaStyle === 'text' ? <span>{chapter.inquiryLabel}</span> : null}
                      <ArrowUpRight
                        className={
                          chapter.ctaStyle === 'icon'
                            ? 'w-5 h-5 shrink-0 text-ivory transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5'
                            : 'w-4 h-4 shrink-0 text-ivory/85 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5'
                        }
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                    </a>
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
});
