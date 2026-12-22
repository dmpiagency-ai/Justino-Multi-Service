import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { ArrowDown, ArrowUpRight } from 'lucide-react';
import { MEDIA_CHAPTERS, type MediaChapterConfig, type MediaChapterId } from '../data/chapters';
import { resolveMediaAssetUrl } from '../config/media';
import { resolveChapterCtaUrl } from '../utils/scrolly';
import {
  MOBILE_HERO_SLIDES,
  clampSlideIndex,
  readConnectionSaveData,
} from '../utils/mobileShowcase';

export interface MobileHeroShowcaseHandle {
  selectSlide: (index: number, options?: { instant?: boolean }) => void;
}

interface MobileHeroShowcaseProps {
  vipUrl: string;
  reducedMotion: boolean;
  onActiveChapterChange?: (chapterIndex: number) => void;
  onPausedChange?: (paused: boolean) => void;
  onScrollToSection: (targetId: string) => void;
}

interface GestureState {
  active: boolean;
  pointerId: number;
  slideIdx: number;
  startX: number;
  startY: number;
  downAt: number;
  isCancelledByScroll: boolean;
  didHoldPause: boolean;
}

const HOLD_PAUSE_DELAY_MS = 180;
const AUTO_ADVANCE_DELAY_MS = 300;
const SCROLL_CANCEL_DY_PX = 10;
const SCROLL_CANCEL_DX_PX = 16;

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
  { vipUrl, reducedMotion, onActiveChapterChange, onPausedChange, onScrollToSection },
  ref
) {
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [enterEpoch, setEnterEpoch] = useState<number>(0);
  const [isHeroInView, setIsHeroInView] = useState<boolean>(true);
  const [isTabHidden, setIsTabHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.hidden : false
  );
  const [saveData, setSaveData] = useState<boolean>(readConnectionSaveData);
  const [saveDataUnlockedSlides, setSaveDataUnlockedSlides] = useState<Record<number, boolean>>({});
  const [playingSlides, setPlayingSlides] = useState<Record<number, boolean>>({});
  const [endedSlides, setEndedSlides] = useState<Record<number, boolean>>({});
  const [failedSlides, setFailedSlides] = useState<Record<number, boolean>>({});
  const [blockedSlides, setBlockedSlides] = useState<Record<number, boolean>>({});
  const [pausedByUserSlides, setPausedByUserSlides] = useState<Record<number, boolean>>({});
  const [holdingSlideIdx, setHoldingSlideIdx] = useState<number | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [playEpochs, setPlayEpochs] = useState<Record<number, number>>({});

  const sectionRef = useRef<HTMLElement | null>(null);
  const activeVideoRef = useRef<HTMLVideoElement | null>(null);
  const scrollParallaxRefs = useRef<Array<HTMLDivElement | null>>([]);
  const holdTimerRef = useRef<number | null>(null);
  const advanceTimerRef = useRef<number | null>(null);
  const gestureRef = useRef<GestureState>({
    active: false,
    pointerId: -1,
    slideIdx: 0,
    startX: 0,
    startY: 0,
    downAt: 0,
    isCancelledByScroll: false,
    didHoldPause: false,
  });

  const activeIndexRef = useRef<number>(0);
  activeIndexRef.current = activeIndex;
  const reducedMotionRef = useRef<boolean>(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  const isHeroInViewRef = useRef<boolean>(isHeroInView);
  isHeroInViewRef.current = isHeroInView;
  const isTabHiddenRef = useRef<boolean>(isTabHidden);
  isTabHiddenRef.current = isTabHidden;
  const pausedByUserRef = useRef<Record<number, boolean>>(pausedByUserSlides);
  pausedByUserRef.current = pausedByUserSlides;
  const endedSlidesRef = useRef<Record<number, boolean>>(endedSlides);
  endedSlidesRef.current = endedSlides;
  const blockedSlidesRef = useRef<Record<number, boolean>>(blockedSlides);
  blockedSlidesRef.current = blockedSlides;
  const saveDataRef = useRef<boolean>(saveData);
  saveDataRef.current = saveData;
  const saveDataUnlockedRef = useRef<Record<number, boolean>>(saveDataUnlockedSlides);
  saveDataUnlockedRef.current = saveDataUnlockedSlides;
  const holdingSlideRef = useRef<number | null>(holdingSlideIdx);
  holdingSlideRef.current = holdingSlideIdx;

  const isHoldingActive = holdingSlideIdx === activeIndex;
  const isPausedByUserActive = Boolean(pausedByUserSlides[activeIndex]);
  const isPausedAnyActive = isHoldingActive || isPausedByUserActive;

  useEffect(() => {
    onPausedChange?.(isPausedAnyActive);
  }, [isPausedAnyActive, onPausedChange]);

  const clearAdvanceTimer = useCallback(() => {
    if (advanceTimerRef.current !== null) {
      window.clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
  }, []);

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, []);

  // Cleanup all timers on unmount
  useEffect(() => {
    return () => {
      clearAdvanceTimer();
      clearHoldTimer();
    };
  }, [clearAdvanceTimer, clearHoldTimer]);

  const attemptPlayVideo = useCallback((video: HTMLVideoElement, slideIdx: number) => {
    video.muted = true;
    video.defaultMuted = true;
    const playPromise = video.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch((err: unknown) => {
        const errName =
          err && typeof err === 'object' && 'name' in err
            ? String((err as { name: string }).name)
            : '';
        // Only mark blocked on real autoplay policy blocks; ignore AbortError on rapid switches
        if (errName === 'NotAllowedError' && activeIndexRef.current === slideIdx) {
          setBlockedSlides((prev) => ({ ...prev, [slideIdx]: true }));
        }
      });
    }
  }, []);

  const selectChapter = useCallback(
    (index: number, options?: { unlockSaveData?: boolean; triggerEnterAnim?: boolean }) => {
      const clamped = clampSlideIndex(index, MOBILE_HERO_SLIDES.length);
      clearAdvanceTimer();
      clearHoldTimer();
      gestureRef.current.active = false;
      setHoldingSlideIdx(null);

      const wasSameSlide = clamped === activeIndexRef.current;
      if (!wasSameSlide) {
        activeIndexRef.current = clamped;
        setActiveIndex(clamped);
        onActiveChapterChange?.(clamped);
        if (options?.triggerEnterAnim !== false) {
          setEnterEpoch((prev) => prev + 1);
        }
      }

      if (options?.unlockSaveData !== false) {
        setSaveDataUnlockedSlides((prev) => (prev[clamped] ? prev : { ...prev, [clamped]: true }));
      }
      setPlayingSlides((prev) => ({ ...prev, [clamped]: false }));
      setEndedSlides((prev) => ({ ...prev, [clamped]: false }));
      setBlockedSlides((prev) => ({ ...prev, [clamped]: false }));
      setFailedSlides((prev) => ({ ...prev, [clamped]: false }));
      setPausedByUserSlides((prev) => ({ ...prev, [clamped]: false }));

      if (wasSameSlide && activeVideoRef.current) {
        const video = activeVideoRef.current;
        try {
          video.currentTime = 0;
        } catch {
          // Ignore seek error before metadata loads
        }
        attemptPlayVideo(video, clamped);
      } else if (wasSameSlide) {
        setPlayEpochs((prev) => ({ ...prev, [clamped]: (prev[clamped] ?? 0) + 1 }));
      }
    },
    [attemptPlayVideo, clearAdvanceTimer, clearHoldTimer, onActiveChapterChange]
  );

  useImperativeHandle(
    ref,
    () => ({
      selectSlide: (index: number) => {
        selectChapter(index, { unlockSaveData: true, triggerEnterAnim: true });
      },
    }),
    [selectChapter]
  );

  // Sync initial chapter index with parent
  useEffect(() => {
    onActiveChapterChange?.(activeIndexRef.current);
  }, [onActiveChapterChange]);

  // Track tab visibility
  useEffect(() => {
    const onVisibilityChange = () => {
      const hidden = document.hidden;
      setIsTabHidden(hidden);
      if (hidden) {
        clearAdvanceTimer();
        clearHoldTimer();
        setHoldingSlideIdx(null);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [clearAdvanceTimer, clearHoldTimer]);

  // Track Data Saver dynamically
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

  // Pause active video immediately when scrolling out of #inicio; resume only if not user-paused or ended
  useEffect(() => {
    const section = sectionRef.current;
    if (!section || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        const inView = Boolean(entry?.isIntersecting);
        setIsHeroInView(inView);
        if (!inView) {
          clearAdvanceTimer();
          clearHoldTimer();
          setHoldingSlideIdx(null);
          const vid = activeVideoRef.current;
          if (vid && !vid.paused) {
            vid.pause();
          }
        }
      },
      { threshold: 0.2 }
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, [clearAdvanceTimer, clearHoldTimer]);

  // Passive scroll + single rAF vertical background parallax (translate3d 0->40px, scale 1.03->1.08 on media ONLY)
  useEffect(() => {
    let rafId = 0;

    const updateParallax = () => {
      rafId = 0;
      const disableMotion = reducedMotionRef.current;
      const vh = window.innerHeight || 844;
      const progress = Math.max(0, Math.min(1, window.scrollY / vh));
      const yPx = progress * 40;
      const scale = 1.03 + progress * 0.05;

      for (let i = 0; i < MOBILE_HERO_SLIDES.length; i++) {
        const el = scrollParallaxRefs.current[i];
        if (!el) continue;
        el.style.transform = disableMotion
          ? ''
          : `translate3d(0, ${yPx.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
      }
    };

    const onScroll = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(updateParallax);
    };

    updateParallax();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, [reducedMotion]);

  // Single active-video one-shot playback controller
  useEffect(() => {
    const video = activeVideoRef.current;
    if (!video) return;

    const targetIdx = activeIndex;
    const isEnded = Boolean(endedSlides[targetIdx]);
    const isFailed = Boolean(failedSlides[targetIdx]);
    const isBlocked = Boolean(blockedSlides[targetIdx]);
    const isPausedByUser = Boolean(pausedByUserSlides[targetIdx]);
    const isHolding = holdingSlideIdx === targetIdx;
    const isSaveDataLocked = saveData && !saveDataUnlockedSlides[targetIdx];

    const canPlay =
      !reducedMotion &&
      !isSaveDataLocked &&
      isHeroInView &&
      !isTabHidden &&
      !isEnded &&
      !isFailed &&
      !isBlocked &&
      !isPausedByUser &&
      !isHolding;

    if (!canPlay) {
      if (!video.paused) {
        video.pause();
      }
      return;
    }

    if (video.paused) {
      attemptPlayVideo(video, targetIdx);
    }
  }, [
    activeIndex,
    attemptPlayVideo,
    blockedSlides,
    endedSlides,
    failedSlides,
    holdingSlideIdx,
    isHeroInView,
    isTabHidden,
    pausedByUserSlides,
    reducedMotion,
    saveData,
    saveDataUnlockedSlides,
  ]);

  // Gesture helpers: physical Hold (>180ms pause -> release resume) + Tap (pause <-> resume / replay ended)
  const finishGesture = useCallback(
    (pointerId: number, cancelled: boolean) => {
      const g = gestureRef.current;
      if (!g.active || g.pointerId !== pointerId) return;

      clearHoldTimer();
      g.active = false;

      if (cancelled || g.isCancelledByScroll) {
        if (g.didHoldPause) {
          setHoldingSlideIdx(null);
          const vid = activeVideoRef.current;
          if (
            vid &&
            activeIndexRef.current === g.slideIdx &&
            isHeroInViewRef.current &&
            !isTabHiddenRef.current &&
            !pausedByUserRef.current[g.slideIdx] &&
            !endedSlidesRef.current[g.slideIdx]
          ) {
            attemptPlayVideo(vid, g.slideIdx);
          }
        }
        return;
      }

      const idx = g.slideIdx;
      const elapsed = performance.now() - g.downAt;
      const vid = activeVideoRef.current;

      // Hold > 180ms: releasing resumes playback to completion
      if (g.didHoldPause || elapsed > HOLD_PAUSE_DELAY_MS) {
        setHoldingSlideIdx(null);
        setPausedByUserSlides((prev) => ({ ...prev, [idx]: false }));
        if (vid && activeIndexRef.current === idx && !endedSlidesRef.current[idx]) {
          attemptPlayVideo(vid, idx);
        }
        return;
      }

      // Quick tap (<= 180ms without drag)
      if (blockedSlidesRef.current[idx] || (saveDataRef.current && !saveDataUnlockedRef.current[idx])) {
        setSaveDataUnlockedSlides((prev) => ({ ...prev, [idx]: true }));
        setBlockedSlides((prev) => ({ ...prev, [idx]: false }));
        setPausedByUserSlides((prev) => ({ ...prev, [idx]: false }));
        setEndedSlides((prev) => ({ ...prev, [idx]: false }));
        if (vid) {
          attemptPlayVideo(vid, idx);
        }
        return;
      }

      if (endedSlidesRef.current[idx]) {
        // Scene already finished (e.g. 05 Casas): restart cleanly from 0s and play again
        clearAdvanceTimer();
        setEndedSlides((prev) => ({ ...prev, [idx]: false }));
        setPausedByUserSlides((prev) => ({ ...prev, [idx]: false }));
        setPlayingSlides((prev) => ({ ...prev, [idx]: false }));
        if (vid) {
          try {
            vid.currentTime = 0;
          } catch {
            // Ignore seek failure
          }
          attemptPlayVideo(vid, idx);
        }
        return;
      }

      if (!vid) return;

      if (!vid.paused && !vid.ended) {
        clearAdvanceTimer();
        vid.pause();
        setPausedByUserSlides((prev) => ({ ...prev, [idx]: true }));
      } else {
        setPausedByUserSlides((prev) => ({ ...prev, [idx]: false }));
        attemptPlayVideo(vid, idx);
      }
    },
    [attemptPlayVideo, clearAdvanceTimer, clearHoldTimer]
  );

  // Window fallback listeners while a gesture is active so releases outside stage never stick hold recoil
  useEffect(() => {
    const onWindowPointerMove = (e: PointerEvent) => {
      const g = gestureRef.current;
      if (!g.active || g.pointerId !== e.pointerId || g.isCancelledByScroll) return;

      const dx = Math.abs(e.clientX - g.startX);
      const dy = Math.abs(e.clientY - g.startY);
      if (dy > SCROLL_CANCEL_DY_PX || dx > SCROLL_CANCEL_DX_PX) {
        g.isCancelledByScroll = true;
        clearHoldTimer();
        if (g.didHoldPause) {
          g.didHoldPause = false;
          setHoldingSlideIdx(null);
          const vid = activeVideoRef.current;
          if (
            vid &&
            activeIndexRef.current === g.slideIdx &&
            isHeroInViewRef.current &&
            !isTabHiddenRef.current &&
            !pausedByUserRef.current[g.slideIdx] &&
            !endedSlidesRef.current[g.slideIdx]
          ) {
            attemptPlayVideo(vid, g.slideIdx);
          }
        }
      }
    };

    const onWindowPointerUp = (e: PointerEvent) => {
      finishGesture(e.pointerId, false);
    };

    const onWindowPointerCancel = (e: PointerEvent) => {
      finishGesture(e.pointerId, true);
    };

    window.addEventListener('pointermove', onWindowPointerMove, { passive: true });
    window.addEventListener('pointerup', onWindowPointerUp, { passive: true });
    window.addEventListener('pointercancel', onWindowPointerCancel, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerCancel);
    };
  }, [attemptPlayVideo, clearHoldTimer, finishGesture]);

  const handleStagePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('a, button, [data-no-stage-tap]')) return;

    clearHoldTimer();
    const slideIdx = activeIndexRef.current;
    gestureRef.current = {
      active: true,
      pointerId: e.pointerId,
      slideIdx,
      startX: e.clientX,
      startY: e.clientY,
      downAt: performance.now(),
      isCancelledByScroll: false,
      didHoldPause: false,
    };

    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      const g = gestureRef.current;
      if (!g.active || g.isCancelledByScroll || activeIndexRef.current !== g.slideIdx) return;

      const vid = activeVideoRef.current;
      if (vid && !vid.paused && !vid.ended) {
        clearAdvanceTimer();
        vid.pause();
        g.didHoldPause = true;
        setHoldingSlideIdx(g.slideIdx);
      }
    }, HOLD_PAUSE_DELAY_MS);
  };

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
      data-video-paused={isPausedAnyActive ? 'true' : 'false'}
      data-holding-pause={isHoldingActive ? 'true' : 'false'}
      data-video-ended={endedSlides[activeIndex] ? 'true' : 'false'}
      style={{ touchAction: 'pan-y' }}
      onPointerDown={handleStagePointerDown}
      className="relative z-10 w-full h-[100svh] bg-[#0D0E10] overflow-x-clip"
    >
      {/* Single Stacked Crossfade Stage (zero overflow-x-auto, zero snap-x) */}
      <div
        data-testid="mobile-hero-stage"
        className="relative w-full h-full overflow-hidden bg-[#0D0E10]"
      >
        {MOBILE_HERO_SLIDES.map((slide, idx) => {
          const chapter = MEDIA_CHAPTERS[slide.chapterIndex] ?? MEDIA_CHAPTERS[0];
          const ctaUrl = resolveChapterCtaUrl(chapter, vipUrl);
          const posterUrl = resolveMediaAssetUrl(slide.imagePath);
          const videoUrl = chapter.mobileVideoUrl;

          const isActive = idx === activeIndex;
          const isPlaying = Boolean(playingSlides[idx]);
          const isEnded = Boolean(endedSlides[idx]);
          const isFailed = Boolean(failedSlides[idx]);
          const isBlocked = Boolean(blockedSlides[idx]);
          const isPausedByUser = Boolean(pausedByUserSlides[idx]);
          const isHolding = holdingSlideIdx === idx;
          const isSaveDataLocked = saveData && !saveDataUnlockedSlides[idx];

          const canPlaySlide =
            isActive &&
            !reducedMotion &&
            !isSaveDataLocked &&
            isHeroInView &&
            !isTabHidden &&
            !isEnded &&
            !isFailed &&
            !isBlocked &&
            !isPausedByUser &&
            !isHolding;

          const shouldMountVideo =
            isActive &&
            !reducedMotion &&
            !isSaveDataLocked &&
            Boolean(videoUrl) &&
            !isFailed &&
            !isBlocked;

          const isVideoVisible = shouldMountVideo && isPlaying && !isEnded;
          const showPosterUnlockPulse =
            isActive && !reducedMotion && (isBlocked || isSaveDataLocked);
          const isBreathing =
            isActive &&
            isEnded &&
            !isPausedByUser &&
            !isHolding &&
            isHeroInView &&
            !isTabHidden &&
            !reducedMotion;
          const isImageFailed = Boolean(failedImages[slide.id]);

          // Tactile physical recoil ONLY on media layer (copy remains 100% static)
          const mediaTouchStyle = isHolding
            ? { transform: 'scale(0.985)', filter: 'brightness(0.93)' }
            : isPausedByUser
              ? { transform: 'scale(0.988)' }
              : { transform: 'scale(1)', filter: 'brightness(1)' };

          return (
            <article
              key={slide.id}
              id={`mobile-slide-${slide.id}`}
              data-slide-index={idx}
              data-testid={`mobile-slide-${slide.id}`}
              aria-label={`${slide.index} ${chapter.title}`}
              aria-hidden={!isActive}
              className={`absolute inset-0 w-full h-full overflow-hidden bg-[#0D0E10] transition-opacity duration-[450ms] ease-out ${
                isActive ? 'opacity-100 pointer-events-auto z-10' : 'opacity-0 pointer-events-none z-0'
              }`}
            >
              {/* Hero Media Area Only: select-none + no touch callout / context menu on hold */}
              <div
                onContextMenu={(e) => e.preventDefault()}
                style={{ WebkitTouchCallout: 'none' }}
                className="absolute inset-0 select-none"
              >
                {/* Passive Vertical Scroll Reaction Layer (translate3d 0->40px, scale 1.03->1.08 on media ONLY) */}
                <div
                  ref={(el) => {
                    scrollParallaxRefs.current[idx] = el;
                  }}
                  data-testid={`mobile-scroll-media-${slide.id}`}
                  className="mobile-scroll-parallax absolute inset-0 will-change-transform"
                >
                  {/* Tactile Physical Hold/Pause Recoil Wrapper (160ms GPU scale + brightness, never alters copy) */}
                  <div
                    data-testid={`mobile-tactile-media-${slide.id}`}
                    style={mediaTouchStyle}
                    className="absolute inset-0 transition-[transform,filter] duration-[160ms] ease-out will-change-transform"
                  >
                    {/* Incoming GPU Scale Entrance (1.04 -> 1.0 over 450ms when switching/advancing) */}
                    <div
                      key={isActive ? `enter-${slide.id}-${enterEpoch}` : `rest-${slide.id}`}
                      className={`absolute inset-0 ${
                        isActive && enterEpoch > 0 && !reducedMotion ? 'mobile-hero-enter' : ''
                      }`}
                    >
                      {/* Gentle GPU Breathing-Hold once settled on poster */}
                      <div
                        data-breathing={isBreathing ? 'true' : 'false'}
                        className={`absolute inset-0 ${isBreathing ? 'breathing-hold' : ''}`}
                      >
                        {/* Vertical Framing Lift Layer matching ContinuousShowcase proportions */}
                        <div
                          data-testid={`mobile-lift-layer-${slide.id}`}
                          data-lift-pct={slide.liftPct}
                          style={{ transform: `translate3d(0, ${slide.liftPct}%, 0)` }}
                          className="absolute inset-0"
                        >
                          {/* Permanent Crisp WebP Poster Layer */}
                          {!isImageFailed ? (
                            <img
                              src={posterUrl}
                              alt={slide.imageAlt}
                              referrerPolicy="no-referrer"
                              decoding="async"
                              loading="eager"
                              fetchPriority={idx === 0 ? 'high' : undefined}
                              draggable={false}
                              data-testid={`mobile-poster-${slide.id}`}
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

                          {/* Discreet radial light pulse if autoplay blocked or Save-Data awaits first tap */}
                          {showPosterUnlockPulse ? (
                            <div
                              aria-hidden="true"
                              data-testid={`mobile-poster-pulse-${slide.id}`}
                              className="poster-unlock-pulse pointer-events-none absolute inset-0"
                            />
                          ) : null}

                          {/* Active-Only One-Shot Direct Cloudinary Video Layer (no loop, no blob:, opacity-0 -> opacity-100 on onPlaying) */}
                          {shouldMountVideo && videoUrl ? (
                            <video
                              key={`${slide.id}-${playEpochs[idx] ?? 0}`}
                              ref={activeVideoRef}
                              src={videoUrl}
                              preload="auto"
                              autoPlay={canPlaySlide}
                              muted
                              playsInline
                              disablePictureInPicture
                              disableRemotePlayback
                              aria-hidden="true"
                              data-testid={`mobile-video-${slide.id}`}
                              data-video-src={videoUrl}
                              data-video-playing={isPlaying ? 'true' : 'false'}
                              data-video-ended={isEnded ? 'true' : 'false'}
                              onCanPlay={(e) => {
                                if (!canPlaySlide) return;
                                const vid = e.currentTarget;
                                if (vid.paused) {
                                  attemptPlayVideo(vid, idx);
                                }
                              }}
                              onPlaying={() => {
                                setPlayingSlides((prev) =>
                                  prev[idx] ? prev : { ...prev, [idx]: true }
                                );
                              }}
                              onTimeUpdate={(e) => {
                                const vid = e.currentTarget;
                                if (!playingSlides[idx] && !vid.paused && vid.currentTime > 0.02) {
                                  setPlayingSlides((prev) =>
                                    prev[idx] ? prev : { ...prev, [idx]: true }
                                  );
                                }
                              }}
                              onEnded={() => {
                                setEndedSlides((prev) =>
                                  prev[idx] ? prev : { ...prev, [idx]: true }
                                );
                                // Hold/pause never advances; on 01..04 wait ~300ms then softly transition & play next scene
                                if (
                                  idx < MOBILE_HERO_SLIDES.length - 1 &&
                                  !pausedByUserRef.current[idx] &&
                                  holdingSlideRef.current !== idx &&
                                  isHeroInViewRef.current &&
                                  !isTabHiddenRef.current
                                ) {
                                  clearAdvanceTimer();
                                  advanceTimerRef.current = window.setTimeout(() => {
                                    advanceTimerRef.current = null;
                                    if (
                                      activeIndexRef.current === idx &&
                                      !pausedByUserRef.current[idx] &&
                                      holdingSlideRef.current !== idx &&
                                      isHeroInViewRef.current &&
                                      !isTabHiddenRef.current
                                    ) {
                                      selectChapter(idx + 1, {
                                        unlockSaveData: false,
                                        triggerEnterAnim: true,
                                      });
                                    }
                                  }, AUTO_ADVANCE_DELAY_MS);
                                }
                              }}
                              onError={() => {
                                setFailedSlides((prev) =>
                                  prev[idx] ? prev : { ...prev, [idx]: true }
                                );
                              }}
                              className={`absolute inset-0 w-full h-full object-cover ${slide.objectPositionClass} pointer-events-none transition-opacity ease-out ${
                                isEnded
                                  ? 'duration-500 opacity-0'
                                  : isVideoVisible
                                    ? 'duration-300 opacity-100'
                                    : 'duration-300 opacity-0'
                              }`}
                            />
                          ) : null}

                          {/* Seamless Bottom Feather melting lifted media edge directly into #0D0E10 floor */}
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute bottom-0 inset-x-0 h-[18%] bg-gradient-to-t from-[#0D0E10] via-[#0D0E10]/72 to-transparent"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Fixed Top Legibility Scrim */}
              <div
                aria-hidden="true"
                className={
                  slide.needsStrongTopScrim
                    ? 'pointer-events-none absolute top-0 inset-x-0 z-10 h-[38%] bg-gradient-to-b from-[#0D0E10] from-20% via-[#0D0E10]/94 via-52% to-transparent'
                    : 'pointer-events-none absolute top-0 inset-x-0 z-10 h-[30%] bg-gradient-to-b from-[#0D0E10]/95 via-[#0D0E10]/55 to-transparent'
                }
              />

              {/* Fixed Bottom Contrast Scrim */}
              <div
                aria-hidden="true"
                className={
                  slide.isCompactBody
                    ? 'pointer-events-none absolute bottom-0 inset-x-0 z-10 h-[46%] bg-gradient-to-t from-[#0D0E10] via-[#0D0E10]/88 via-45% to-transparent'
                    : 'pointer-events-none absolute bottom-0 inset-x-0 z-10 h-[52%] bg-gradient-to-t from-[#0D0E10] via-[#0D0E10]/85 via-42% to-transparent'
                }
              />

              {/* Static Editorial Copy + Circular Arrow CTA + Quem somos cue (100% frozen position & text) */}
              <div className="pointer-events-none relative z-20 w-full h-full flex flex-col justify-end px-5 sm:px-8 pb-[max(3.75rem,calc(env(safe-area-inset-bottom)+2.75rem))] box-border">
                <div className="max-w-lg">
                  <div className="pr-6 sm:pr-10">
                    <h2
                      style={{ textWrap: 'balance' }}
                      className="font-display font-bold uppercase text-[clamp(1.85rem,7.8vw,2.65rem)] leading-[1.06] tracking-[0.065em] text-ivory antialiased"
                    >
                      <span>{chapter.title}</span>
                      <span className="text-[#D91B7A] tracking-normal">.</span>
                    </h2>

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
                      onClick={() => onScrollToSection('presenca')}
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
                      className="pointer-events-auto group btn-glass w-12 h-12 rounded-full inline-flex items-center justify-center text-ivory shrink-0 focus-ivory transition-[border-color,background-color,box-shadow] duration-300"
                    >
                      <ArrowUpRight
                        className="w-5 h-5 shrink-0 text-ivory transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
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
