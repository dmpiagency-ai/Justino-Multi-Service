import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { ArrowDown, ArrowUpRight, Pause, Play } from 'lucide-react';
import { MEDIA_CHAPTERS, type MediaChapterConfig, type MediaChapterId } from '../data/chapters';
import { resolveMediaAssetUrl } from '../config/media';
import { resolveChapterCtaUrl } from '../utils/scrolly';
import {
  MOBILE_HERO_SLIDES,
  MOBILE_HOLD_PAUSE_DELAY_MS,
  MOBILE_SWIPE_TRANSITION_MS,
  MOBILE_VIDEO_MOUNT_DEBOUNCE_MS,
  type MobilePointerState,
  clampSlideIndex,
  classifyPointerGestureMode,
  computeDampedDragX,
  computeVerticalCurtainState,
  computeVideoProgress,
  getAdjacentPosterIndices,
  readConnectionSaveData,
  resolveHorizontalFlickTarget,
  resolvePointerReleaseAction,
  resolveVideoDurationSec,
  shouldAllowVideoMount,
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
  pointerId: number | null;
  slideIdx: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  startScrollY: number;
  downAt: number;
  pointerState: MobilePointerState;
  didHoldPause: boolean;
}

const AUTOPLAY_ON_ENTER = true;
const AUTO_ADVANCE_DELAY_MS = 300;
const EARLY_SMARTPHONES_EXIT_SEC = 0.35;
const PLAY_BADGE_FADE_MS = 450;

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

function releaseVideoDecoder(video: HTMLVideoElement | null) {
  if (!video) return;
  try {
    video.pause();
    video.removeAttribute('src');
    video.load();
  } catch {
    // Ignore media release errors on detached nodes
  }
}

interface SingleHeroVideoProps {
  slideId: string;
  slideIndex: number;
  videoUrl: string;
  objectPositionClass: string;
  canPlaySlide: boolean;
  isPlaying: boolean;
  isEnded: boolean;
  isVideoVisible: boolean;
  videoRef: React.MutableRefObject<HTMLVideoElement | null>;
  onCanPlay: (video: HTMLVideoElement) => void;
  onPlaying: (video: HTMLVideoElement) => void;
  onPause: () => void;
  onTimeUpdate: (video: HTMLVideoElement) => void;
  onEnded: () => void;
  onError: () => void;
}

function SingleHeroVideo({
  slideId,
  slideIndex,
  videoUrl,
  objectPositionClass,
  canPlaySlide,
  isPlaying,
  isEnded,
  isVideoVisible,
  videoRef,
  onCanPlay,
  onPlaying,
  onPause,
  onTimeUpdate,
  onEnded,
  onError,
}: SingleHeroVideoProps) {
  const localRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = localRef.current;
    videoRef.current = el;
    return () => {
      if (videoRef.current === el) {
        videoRef.current = null;
      }
      releaseVideoDecoder(el);
    };
  }, [slideId, videoRef]);

  return (
    <video
      ref={localRef}
      src={videoUrl}
      preload="auto"
      autoPlay={canPlaySlide}
      muted
      playsInline
      disablePictureInPicture
      disableRemotePlayback
      aria-hidden="true"
      data-testid={`mobile-video-${slideId}`}
      data-slide-index={slideIndex}
      data-video-src={videoUrl}
      data-video-playing={isPlaying ? 'true' : 'false'}
      data-video-ended={isEnded ? 'true' : 'false'}
      onCanPlay={(e) => onCanPlay(e.currentTarget)}
      onPlaying={(e) => onPlaying(e.currentTarget)}
      onPause={onPause}
      onTimeUpdate={(e) => onTimeUpdate(e.currentTarget)}
      onEnded={onEnded}
      onError={onError}
      className={`absolute inset-0 w-full h-full object-cover ${objectPositionClass} pointer-events-none transition-opacity ease-out ${
        isEnded
          ? 'duration-500 opacity-0'
          : isVideoVisible
            ? 'duration-300 opacity-100'
            : 'duration-300 opacity-0'
      }`}
    />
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
  const [videoMountIndex, setVideoMountIndex] = useState<number>(0);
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
  const [mountedPosters, setMountedPosters] = useState<Record<number, boolean>>({ 0: true });
  const [enterDirection, setEnterDirection] = useState<-1 | 0 | 1>(0);
  const [resumeBadgeEpoch, setResumeBadgeEpoch] = useState<number>(0);
  const [showResumeBadge, setShowResumeBadge] = useState<boolean>(false);

  const sectionRef = useRef<HTMLElement | null>(null);
  const activeVideoRef = useRef<HTMLVideoElement | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const progressRafRef = useRef<number>(0);
  const scrollParallaxRefs = useRef<Array<HTMLDivElement | null>>([]);
  const dragMediaRefs = useRef<Array<HTMLDivElement | null>>([]);
  const scrollScrimRefs = useRef<Array<HTMLDivElement | null>>([]);

  const epochRef = useRef<number>(0);
  const holdTimerRef = useRef<number | null>(null);
  const advanceTimerRef = useRef<number | null>(null);
  const mountDebounceTimerRef = useRef<number | null>(null);
  const resumeBadgeTimerRef = useRef<number | null>(null);
  const dragRafRef = useRef<number>(0);
  const dragResetTimersRef = useRef<Record<number, number>>({});
  const earlyAdvanceKeyRef = useRef<string>('');
  const preloadedPostersRef = useRef<Set<string>>(new Set());

  const gestureRef = useRef<GestureState>({
    active: false,
    pointerId: null,
    slideIdx: 0,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    startScrollY: 0,
    downAt: 0,
    pointerState: 'idle',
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
  const playEpochsRef = useRef<Record<number, number>>(playEpochs);
  playEpochsRef.current = playEpochs;

  const isHoldingActive = holdingSlideIdx === activeIndex;
  const isPausedByUserActive = Boolean(pausedByUserSlides[activeIndex]);
  const isPausedAnyActive = isHoldingActive || isPausedByUserActive;
  const isEndedActive = Boolean(endedSlides[activeIndex]);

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

  const clearMountDebounceTimer = useCallback(() => {
    if (mountDebounceTimerRef.current !== null) {
      window.clearTimeout(mountDebounceTimerRef.current);
      mountDebounceTimerRef.current = null;
    }
  }, []);

  const clearResumeBadgeTimer = useCallback(() => {
    if (resumeBadgeTimerRef.current !== null) {
      window.clearTimeout(resumeBadgeTimerRef.current);
      resumeBadgeTimerRef.current = null;
    }
  }, []);

  const clearDragRaf = useCallback(() => {
    if (dragRafRef.current !== 0) {
      window.cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = 0;
    }
  }, []);

  const stopProgressRaf = useCallback(() => {
    if (progressRafRef.current !== 0) {
      window.cancelAnimationFrame(progressRafRef.current);
      progressRafRef.current = 0;
    }
  }, []);

  const setProgressScaleX = useCallback((progress: number) => {
    const bar = progressBarRef.current;
    if (!bar) return;
    const clamped = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
    bar.style.transform = `scaleX(${clamped.toFixed(4)})`;
  }, []);

  const triggerResumePlayBadge = useCallback(() => {
    clearResumeBadgeTimer();
    setShowResumeBadge(true);
    setResumeBadgeEpoch((prev) => prev + 1);
    const capturedEpoch = epochRef.current;
    resumeBadgeTimerRef.current = window.setTimeout(() => {
      resumeBadgeTimerRef.current = null;
      if (epochRef.current !== capturedEpoch) return;
      setShowResumeBadge(false);
    }, PLAY_BADGE_FADE_MS);
  }, [clearResumeBadgeTimer]);

  const clearDragResetTimer = useCallback((idx: number) => {
    const existing = dragResetTimersRef.current[idx];
    if (existing !== undefined) {
      window.clearTimeout(existing);
      delete dragResetTimersRef.current[idx];
    }
  }, []);

  const resetDragMediaLayer = useCallback(
    (idx: number, animate: boolean) => {
      clearDragResetTimer(idx);
      const el = dragMediaRefs.current[idx];
      if (!el) return;
      if (!animate || reducedMotionRef.current) {
        el.style.transition = '';
        el.style.transform = '';
        return;
      }
      el.style.transition = 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)';
      el.style.transform = 'translate3d(0, 0, 0) scale(1)';
      dragResetTimersRef.current[idx] = window.setTimeout(() => {
        delete dragResetTimersRef.current[idx];
        const currentEl = dragMediaRefs.current[idx];
        if (currentEl) {
          currentEl.style.transition = '';
          currentEl.style.transform = '';
        }
      }, 215);
    },
    [clearDragResetTimer]
  );

  // Cleanup all timers, rAF loops & decoder on unmount
  useEffect(() => {
    const resetTimers = dragResetTimersRef.current;
    return () => {
      epochRef.current += 1;
      clearAdvanceTimer();
      clearHoldTimer();
      clearMountDebounceTimer();
      clearResumeBadgeTimer();
      clearDragRaf();
      stopProgressRaf();
      Object.values(resetTimers).forEach((id) => window.clearTimeout(id));
      releaseVideoDecoder(activeVideoRef.current);
    };
  }, [
    clearAdvanceTimer,
    clearDragRaf,
    clearHoldTimer,
    clearMountDebounceTimer,
    clearResumeBadgeTimer,
    stopProgressRaf,
  ]);

  // Preload only adjacent posters via Image() (never preload videos)
  useEffect(() => {
    if (typeof Image === 'undefined') return;
    const neighbors = getAdjacentPosterIndices(activeIndex, MOBILE_HERO_SLIDES.length);
    for (const neighborIdx of neighbors) {
      const slide = MOBILE_HERO_SLIDES[neighborIdx];
      if (!slide) continue;
      const url = resolveMediaAssetUrl(slide.imagePath);
      if (preloadedPostersRef.current.has(url)) continue;
      preloadedPostersRef.current.add(url);
      const img = new Image();
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.src = url;
    }
  }, [activeIndex]);

  const safePlayVideo = useCallback(
    (video: HTMLVideoElement, slideIdx: number, expectedEpoch = epochRef.current) => {
      if (epochRef.current !== expectedEpoch || activeIndexRef.current !== slideIdx) return;
      video.muted = true;
      video.defaultMuted = true;
      const playPromise = video.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err: unknown) => {
          if (epochRef.current !== expectedEpoch || activeIndexRef.current !== slideIdx) return;
          const errName =
            err && typeof err === 'object' && 'name' in err
              ? String((err as { name: string }).name)
              : '';
          // Only mark blocked on real autoplay policy blocks; ignore AbortError on rapid switches
          if (errName === 'NotAllowedError') {
            setBlockedSlides((prev) => ({ ...prev, [slideIdx]: true }));
          }
        });
      }
    },
    []
  );

  const cancelActiveGesture = useCallback(
    (resumeHoldPlayback: boolean) => {
      clearHoldTimer();
      clearDragRaf();
      const g = gestureRef.current;
      if (!g.active && g.pointerState === 'idle') return;
      const idx = g.slideIdx;
      const wasHoldPaused = g.didHoldPause;
      g.active = false;
      g.pointerId = null;
      g.pointerState = 'idle';
      g.didHoldPause = false;
      resetDragMediaLayer(idx, true);
      if (wasHoldPaused) {
        setHoldingSlideIdx(null);
        const vid = activeVideoRef.current;
        if (
          resumeHoldPlayback &&
          vid &&
          activeIndexRef.current === idx &&
          isHeroInViewRef.current &&
          !isTabHiddenRef.current &&
          !pausedByUserRef.current[idx] &&
          !endedSlidesRef.current[idx]
        ) {
          safePlayVideo(vid, idx, epochRef.current);
        }
      }
    },
    [clearDragRaf, clearHoldTimer, resetDragMediaLayer, safePlayVideo]
  );

  const selectChapter = useCallback(
    (
      index: number,
      options?: {
        unlockSaveData?: boolean;
        triggerEnterAnim?: boolean;
        direction?: -1 | 0 | 1;
        debounceMount?: boolean;
      }
    ) => {
      const clamped = clampSlideIndex(index, MOBILE_HERO_SLIDES.length);
      epochRef.current += 1;
      const nextEpoch = epochRef.current;

      clearAdvanceTimer();
      clearHoldTimer();
      clearMountDebounceTimer();
      clearResumeBadgeTimer();
      clearDragRaf();
      stopProgressRaf();
      setShowResumeBadge(false);
      setProgressScaleX(0);

      gestureRef.current.active = false;
      gestureRef.current.pointerId = null;
      gestureRef.current.pointerState = 'idle';
      gestureRef.current.didHoldPause = false;
      setHoldingSlideIdx(null);

      const prevIdx = activeIndexRef.current;
      const wasSameSlide = clamped === prevIdx;
      const direction = options?.direction ?? 0;

      if (!wasSameSlide) {
        // Immediately release previous scene decoder so only <= 1 decoder is ever active
        releaseVideoDecoder(activeVideoRef.current);

        clearDragResetTimer(clamped);
        const incomingDragEl = dragMediaRefs.current[clamped];
        if (incomingDragEl) {
          incomingDragEl.style.transition = '';
          incomingDragEl.style.transform = '';
        }

        const outgoingDragEl = dragMediaRefs.current[prevIdx];
        if (outgoingDragEl) {
          clearDragResetTimer(prevIdx);
          if (direction !== 0 && !reducedMotionRef.current) {
            const exitX = direction > 0 ? -32 : 32;
            outgoingDragEl.style.transition = `transform ${MOBILE_SWIPE_TRANSITION_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`;
            outgoingDragEl.style.transform = `translate3d(${exitX}px, 0, 0) scale(1)`;
            dragResetTimersRef.current[prevIdx] = window.setTimeout(() => {
              delete dragResetTimersRef.current[prevIdx];
              const targetEl = dragMediaRefs.current[prevIdx];
              if (targetEl && activeIndexRef.current !== prevIdx) {
                targetEl.style.transition = '';
                targetEl.style.transform = '';
              }
            }, MOBILE_SWIPE_TRANSITION_MS + 20);
          } else {
            outgoingDragEl.style.transition = '';
            outgoingDragEl.style.transform = '';
          }
        }

        earlyAdvanceKeyRef.current = '';
        activeIndexRef.current = clamped;
        setActiveIndex(clamped);
        setEnterDirection(direction);
        setMountedPosters((prev) => (prev[clamped] ? prev : { ...prev, [clamped]: true }));
        onActiveChapterChange?.(clamped);
        if (options?.triggerEnterAnim !== false) {
          setEnterEpoch((prev) => prev + 1);
        }

        if (options?.debounceMount) {
          // Rapid flick chain protection (~120ms): posters swap at 60fps while skipped scenes never touch network/decoder
          setVideoMountIndex(-1);
          mountDebounceTimerRef.current = window.setTimeout(() => {
            mountDebounceTimerRef.current = null;
            if (epochRef.current !== nextEpoch || activeIndexRef.current !== clamped) return;
            setVideoMountIndex(clamped);
          }, MOBILE_VIDEO_MOUNT_DEBOUNCE_MS);
        } else {
          setVideoMountIndex(clamped);
        }
      } else {
        setVideoMountIndex(clamped);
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
        earlyAdvanceKeyRef.current = '';
        try {
          video.currentTime = 0;
        } catch {
          // Ignore seek error before metadata loads
        }
        safePlayVideo(video, clamped, nextEpoch);
      } else if (wasSameSlide) {
        setPlayEpochs((prev) => ({ ...prev, [clamped]: (prev[clamped] ?? 0) + 1 }));
      }
    },
    [
      clearAdvanceTimer,
      clearDragRaf,
      clearDragResetTimer,
      clearHoldTimer,
      clearMountDebounceTimer,
      clearResumeBadgeTimer,
      onActiveChapterChange,
      safePlayVideo,
      setProgressScaleX,
      stopProgressRaf,
    ]
  );

  useImperativeHandle(
    ref,
    () => ({
      selectSlide: (index: number) => {
        selectChapter(index, {
          unlockSaveData: true,
          triggerEnterAnim: true,
          debounceMount: false,
        });
      },
    }),
    [selectChapter]
  );

  // Sync initial chapter index with parent
  useEffect(() => {
    onActiveChapterChange?.(activeIndexRef.current);
  }, [onActiveChapterChange]);

  // Track tab visibility & window blur: deterministically pause & clear any stuck gesture state
  useEffect(() => {
    const onVisibilityChange = () => {
      const hidden = document.hidden;
      setIsTabHidden(hidden);
      if (hidden) {
        clearAdvanceTimer();
        cancelActiveGesture(false);
        const vid = activeVideoRef.current;
        if (vid && !vid.paused) {
          vid.pause();
        }
      }
    };
    const onWindowBlur = () => {
      clearAdvanceTimer();
      cancelActiveGesture(false);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [cancelActiveGesture, clearAdvanceTimer]);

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

  // Pause active video immediately when scrolling out of #inicio; resume at exact frame on return unless user-paused/ended
  useEffect(() => {
    const section = sectionRef.current;
    if (!section || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        const inView = Boolean(entry?.isIntersecting);
        setIsHeroInView(inView);
        if (!inView) {
          clearAdvanceTimer();
          cancelActiveGesture(false);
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
  }, [cancelActiveGesture, clearAdvanceTimer]);

  // Passive scroll + single rAF 1:1 vertical GPU curtain parallax & depth scrim (0 setState during scroll)
  useEffect(() => {
    let rafId = 0;

    const updateParallax = () => {
      rafId = 0;
      const disableMotion = reducedMotionRef.current;
      const heroH = sectionRef.current?.offsetHeight || window.innerHeight || 844;
      const { yPx, scale, scrimOpacity } = computeVerticalCurtainState(
        window.scrollY,
        heroH,
        disableMotion
      );

      for (let i = 0; i < MOBILE_HERO_SLIDES.length; i++) {
        const el = scrollParallaxRefs.current[i];
        if (el) {
          el.style.transform = disableMotion
            ? ''
            : `translate3d(0, ${yPx.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
        }
        const scrimEl = scrollScrimRefs.current[i];
        if (scrimEl) {
          scrimEl.style.opacity = disableMotion ? '0' : scrimOpacity.toFixed(4);
        }
      }
    };

    const onScroll = () => {
      const g = gestureRef.current;
      if (
        g.active &&
        Math.abs(window.scrollY - g.startScrollY) > 6 &&
        g.pointerState !== 'vertical_scroll'
      ) {
        g.pointerState = 'vertical_scroll';
        clearHoldTimer();
        clearDragRaf();
        resetDragMediaLayer(g.slideIdx, true);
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
            safePlayVideo(vid, g.slideIdx, epochRef.current);
          }
        }
      }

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
  }, [clearDragRaf, clearHoldTimer, reducedMotion, resetDragMediaLayer, safePlayVideo]);

  // Single active-video one-shot playback controller + rAF 2px Magenta hairline sync
  const canPlayActive =
    AUTOPLAY_ON_ENTER &&
    videoMountIndex === activeIndex &&
    !reducedMotion &&
    !(saveData && !saveDataUnlockedSlides[activeIndex]) &&
    isHeroInView &&
    !isTabHidden &&
    !endedSlides[activeIndex] &&
    !failedSlides[activeIndex] &&
    !blockedSlides[activeIndex] &&
    !pausedByUserSlides[activeIndex] &&
    holdingSlideIdx !== activeIndex;

  useEffect(() => {
    const video = activeVideoRef.current;
    if (!video) {
      stopProgressRaf();
      return;
    }

    const targetIdx = activeIndex;
    const expectedEpoch = epochRef.current;

    if (!canPlayActive) {
      stopProgressRaf();
      if (!video.paused) {
        video.pause();
      }
      const duration = resolveVideoDurationSec(video.duration, targetIdx);
      setProgressScaleX(computeVideoProgress(video.currentTime, duration));
      return;
    }

    if (video.paused) {
      safePlayVideo(video, targetIdx, expectedEpoch);
    }

    const tickProgress = () => {
      progressRafRef.current = 0;
      const vid = activeVideoRef.current;
      if (
        !vid ||
        epochRef.current !== expectedEpoch ||
        activeIndexRef.current !== targetIdx ||
        vid.paused ||
        vid.ended
      ) {
        return;
      }
      const duration = resolveVideoDurationSec(vid.duration, targetIdx);
      setProgressScaleX(computeVideoProgress(vid.currentTime, duration));
      progressRafRef.current = window.requestAnimationFrame(tickProgress);
    };

    if (!video.paused && progressRafRef.current === 0) {
      progressRafRef.current = window.requestAnimationFrame(tickProgress);
    }

    return () => {
      stopProgressRaf();
    };
  }, [activeIndex, canPlayActive, safePlayVideo, setProgressScaleX, stopProgressRaf, videoMountIndex]);

  // Toggle play/pause helper (used by quick tap & Space key)
  const togglePlayPauseActive = useCallback(() => {
    const idx = activeIndexRef.current;
    const vid = activeVideoRef.current;
    const expectedEpoch = epochRef.current;

    if (blockedSlidesRef.current[idx] || (saveDataRef.current && !saveDataUnlockedRef.current[idx])) {
      setSaveDataUnlockedSlides((prev) => ({ ...prev, [idx]: true }));
      setBlockedSlides((prev) => ({ ...prev, [idx]: false }));
      setPausedByUserSlides((prev) => ({ ...prev, [idx]: false }));
      setEndedSlides((prev) => ({ ...prev, [idx]: false }));
      setVideoMountIndex(idx);
      triggerResumePlayBadge();
      if (vid) {
        safePlayVideo(vid, idx, expectedEpoch);
      }
      return;
    }

    if (endedSlidesRef.current[idx]) {
      clearAdvanceTimer();
      earlyAdvanceKeyRef.current = '';
      setProgressScaleX(0);
      setEndedSlides((prev) => ({ ...prev, [idx]: false }));
      setPausedByUserSlides((prev) => ({ ...prev, [idx]: false }));
      setPlayingSlides((prev) => ({ ...prev, [idx]: false }));
      setVideoMountIndex(idx);
      triggerResumePlayBadge();
      if (vid) {
        try {
          vid.currentTime = 0;
        } catch {
          // Ignore seek failure
        }
        safePlayVideo(vid, idx, expectedEpoch);
      }
      return;
    }

    if (!pausedByUserRef.current[idx]) {
      clearAdvanceTimer();
      clearResumeBadgeTimer();
      setShowResumeBadge(false);
      if (vid && !vid.paused) {
        vid.pause();
      }
      setPausedByUserSlides((prev) => ({ ...prev, [idx]: true }));
    } else {
      setPausedByUserSlides((prev) => ({ ...prev, [idx]: false }));
      triggerResumePlayBadge();
      if (vid) {
        safePlayVideo(vid, idx, expectedEpoch);
      }
    }
  }, [clearAdvanceTimer, clearResumeBadgeTimer, safePlayVideo, setProgressScaleX, triggerResumePlayBadge]);

  // Deterministic gesture finish handler (flick, hold release, tap, cancel)
  const finishGesture = useCallback(
    (pointerId: number, clientX: number, clientY: number, cancelled: boolean) => {
      const g = gestureRef.current;
      if (!g.active || g.pointerId !== pointerId) return;

      clearHoldTimer();
      clearDragRaf();
      const idx = g.slideIdx;
      const pointerState = g.pointerState;
      const didHoldPause = g.didHoldPause;
      const effectiveX = Number.isFinite(clientX) ? clientX : g.lastX;
      const effectiveY = Number.isFinite(clientY) ? clientY : g.lastY;
      const dx = effectiveX - g.startX;
      const dy = effectiveY - g.startY;
      const elapsedMs = performance.now() - g.downAt;

      g.active = false;
      g.pointerId = null;
      g.pointerState = 'idle';
      g.didHoldPause = false;

      if (cancelled) {
        resetDragMediaLayer(idx, true);
        if (didHoldPause) {
          setHoldingSlideIdx(null);
        }
        return;
      }

      const action = resolvePointerReleaseAction({
        pointerState,
        dx,
        dy,
        elapsedMs,
        didHoldPause,
      });

      if (action === 'flick_check') {
        const targetIdx = resolveHorizontalFlickTarget({
          dx,
          elapsedMs,
          activeIndex: idx,
        });
        if (targetIdx !== null && targetIdx !== idx) {
          const direction: -1 | 1 = targetIdx > idx ? 1 : -1;
          selectChapter(targetIdx, {
            unlockSaveData: true,
            triggerEnterAnim: true,
            direction,
            debounceMount: true,
          });
        } else {
          resetDragMediaLayer(idx, true);
        }
        return;
      }

      if (action === 'cancel') {
        resetDragMediaLayer(idx, true);
        if (didHoldPause) {
          setHoldingSlideIdx(null);
          const vid = activeVideoRef.current;
          if (
            vid &&
            activeIndexRef.current === idx &&
            isHeroInViewRef.current &&
            !isTabHiddenRef.current &&
            !pausedByUserRef.current[idx] &&
            !endedSlidesRef.current[idx]
          ) {
            safePlayVideo(vid, idx, epochRef.current);
          }
        }
        return;
      }

      if (action === 'resume_from_hold') {
        setHoldingSlideIdx(null);
        setPausedByUserSlides((prev) => ({ ...prev, [idx]: false }));
        const vid = activeVideoRef.current;
        if (vid && activeIndexRef.current === idx && !endedSlidesRef.current[idx]) {
          triggerResumePlayBadge();
          safePlayVideo(vid, idx, epochRef.current);
        }
        return;
      }

      // Quick tap
      togglePlayPauseActive();
    },
    [
      clearDragRaf,
      clearHoldTimer,
      resetDragMediaLayer,
      safePlayVideo,
      selectChapter,
      togglePlayPauseActive,
      triggerResumePlayBadge,
    ]
  );

  // Window listeners for active gesture tracking & clean release/cancel
  useEffect(() => {
    const onWindowPointerMove = (e: PointerEvent) => {
      const g = gestureRef.current;
      if (!g.active || g.pointerId !== e.pointerId) return;

      const dx = e.clientX - g.startX;
      const dy = e.clientY - g.startY;
      g.lastX = e.clientX;
      g.lastY = e.clientY;

      if (g.pointerState === 'vertical_scroll') return;

      if (g.pointerState === 'pressing' || g.pointerState === 'holding') {
        const legacyMode = classifyPointerGestureMode(dx, dy, 'idle');
        if (legacyMode === 'idle') return;
        g.pointerState = legacyMode === 'vertical' ? 'vertical_scroll' : 'horizontal_drag';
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
            safePlayVideo(vid, g.slideIdx, epochRef.current);
          }
        }

        if (g.pointerState === 'vertical_scroll') {
          resetDragMediaLayer(g.slideIdx, true);
          return;
        }
      }

      if (g.pointerState === 'horizontal_drag') {
        if (dragRafRef.current !== 0) return;
        dragRafRef.current = window.requestAnimationFrame(() => {
          dragRafRef.current = 0;
          const activeG = gestureRef.current;
          if (!activeG.active || activeG.pointerState !== 'horizontal_drag') return;
          const el = dragMediaRefs.current[activeG.slideIdx];
          if (!el) return;
          if (reducedMotionRef.current) {
            el.style.transition = '';
            el.style.transform = '';
            return;
          }
          const dragX = computeDampedDragX(activeG.lastX - activeG.startX, activeG.slideIdx);
          el.style.transition = 'none';
          el.style.transform = `translate3d(${dragX.toFixed(2)}px, 0, 0) scale(1.015)`;
        });
      }
    };

    const onWindowPointerUp = (e: PointerEvent) => {
      finishGesture(e.pointerId, e.clientX, e.clientY, false);
    };

    const onWindowPointerCancel = (e: PointerEvent) => {
      finishGesture(e.pointerId, e.clientX, e.clientY, true);
    };

    window.addEventListener('pointermove', onWindowPointerMove, { passive: true });
    window.addEventListener('pointerup', onWindowPointerUp, { passive: true });
    window.addEventListener('pointercancel', onWindowPointerCancel, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerCancel);
    };
  }, [clearHoldTimer, finishGesture, resetDragMediaLayer, safePlayVideo]);

  const handleStagePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    // Ignore multi-touch while an existing pointer owns the gesture
    if (gestureRef.current.active && gestureRef.current.pointerId !== null) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('a, button, [data-no-stage-tap], header, nav')) return;

    clearHoldTimer();
    clearDragRaf();
    const slideIdx = activeIndexRef.current;
    clearDragResetTimer(slideIdx);
    const capturedEpoch = epochRef.current;

    gestureRef.current = {
      active: true,
      pointerId: e.pointerId,
      slideIdx,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      startScrollY: window.scrollY,
      downAt: performance.now(),
      pointerState: 'pressing',
      didHoldPause: false,
    };

    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      const g = gestureRef.current;
      if (
        !g.active ||
        g.pointerState !== 'pressing' ||
        epochRef.current !== capturedEpoch ||
        activeIndexRef.current !== g.slideIdx
      ) {
        return;
      }

      const vid = activeVideoRef.current;
      const canHoldPause =
        !pausedByUserRef.current[g.slideIdx] &&
        !endedSlidesRef.current[g.slideIdx] &&
        !(vid && vid.ended);
      if (canHoldPause) {
        clearAdvanceTimer();
        clearResumeBadgeTimer();
        setShowResumeBadge(false);
        if (vid && !vid.paused) {
          vid.pause();
        }
        g.pointerState = 'holding';
        g.didHoldPause = true;
        setHoldingSlideIdx(g.slideIdx);
      }
    }, MOBILE_HOLD_PAUSE_DELAY_MS);
  };

  const handleStageKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
    const targetEl = e.target as HTMLElement | null;
    if (
      targetEl &&
      targetEl !== e.currentTarget &&
      targetEl.closest('button, a, input, textarea, select, [contenteditable="true"]')
    ) {
      return;
    }

    if (e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault();
      togglePlayPauseActive();
      return;
    }

    if (e.key === 'ArrowRight') {
      const next = activeIndexRef.current + 1;
      if (next < MOBILE_HERO_SLIDES.length) {
        e.preventDefault();
        selectChapter(next, {
          unlockSaveData: true,
          triggerEnterAnim: true,
          direction: 1,
          debounceMount: false,
        });
      }
      return;
    }

    if (e.key === 'ArrowLeft') {
      const prev = activeIndexRef.current - 1;
      if (prev >= 0) {
        e.preventDefault();
        selectChapter(prev, {
          unlockSaveData: true,
          triggerEnterAnim: true,
          direction: -1,
          debounceMount: false,
        });
      }
    }
  };

  const activeSlide = MOBILE_HERO_SLIDES[activeIndex] ?? MOBILE_HERO_SLIDES[0];
  const showProgressBar =
    videoMountIndex === activeIndex &&
    !reducedMotion &&
    !isEndedActive &&
    !failedSlides[activeIndex] &&
    !blockedSlides[activeIndex] &&
    !(saveData && !saveDataUnlockedSlides[activeIndex]);

  const indicatorState: 'paused' | 'resuming' | 'hidden' = isPausedAnyActive
    ? 'paused'
    : showResumeBadge
      ? 'resuming'
      : 'hidden';

  return (
    <section
      id="inicio"
      ref={sectionRef}
      tabIndex={0}
      aria-label="Vitrine de destaques"
      data-testid="mobile-hero-showcase"
      data-active-chapter={activeSlide.id}
      data-active-index={activeIndex}
      data-hero-in-view={isHeroInView ? 'true' : 'false'}
      data-save-data={saveData ? 'true' : 'false'}
      data-video-paused={isPausedAnyActive ? 'true' : 'false'}
      data-holding-pause={isHoldingActive ? 'true' : 'false'}
      data-video-ended={isEndedActive ? 'true' : 'false'}
      data-video-mount-index={videoMountIndex}
      style={{ touchAction: 'pan-y' }}
      onPointerDown={handleStagePointerDown}
      onKeyDown={handleStageKeyDown}
      className="relative z-10 w-full h-[100svh] bg-[#0D0E10] overflow-x-clip focus:outline-none"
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

          const shouldMountVideo = shouldAllowVideoMount({
            slideIndex: idx,
            activeIndex,
            videoMountIndex,
            reducedMotion,
            isSaveDataLocked,
            hasVideoUrl: Boolean(videoUrl),
            isFailed,
            isBlocked,
          });

          const canPlaySlide =
            AUTOPLAY_ON_ENTER &&
            shouldMountVideo &&
            isHeroInView &&
            !isTabHidden &&
            !isEnded &&
            !isPausedByUser &&
            !isHolding;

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
          const shouldMountPoster = isActive || Boolean(mountedPosters[idx]);

          // Tactile physical recoil ONLY on media layer (GPU transform only; scrim handles darkening)
          const mediaTouchStyle = isHolding
            ? { transform: 'scale(0.985)' }
            : isPausedByUser
              ? { transform: 'scale(0.988)' }
              : { transform: 'scale(1)' };

          const enterAnimClass =
            isActive && enterEpoch > 0 && !reducedMotion
              ? enterDirection > 0
                ? 'mobile-hero-enter-next'
                : enterDirection < 0
                  ? 'mobile-hero-enter-prev'
                  : 'mobile-hero-enter'
              : '';

          const opacityTransitionClass =
            enterDirection !== 0 && !reducedMotion
              ? 'transition-opacity duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)]'
              : 'transition-opacity duration-[450ms] ease-out';

          return (
            <article
              key={slide.id}
              id={`mobile-slide-${slide.id}`}
              data-slide-index={idx}
              data-testid={`mobile-slide-${slide.id}`}
              aria-label={`${slide.index} ${chapter.title}`}
              aria-hidden={!isActive}
              className={`absolute inset-0 w-full h-full overflow-hidden bg-[#0D0E10] ${opacityTransitionClass} ${
                isActive ? 'opacity-100 pointer-events-auto z-10' : 'opacity-0 pointer-events-none z-0'
              }`}
            >
              {/* Hero Media Area Only: select-none + no touch callout / context menu on hold */}
              <div
                onContextMenu={(e) => e.preventDefault()}
                style={{ WebkitTouchCallout: 'none' }}
                className="absolute inset-0 select-none"
              >
                {/* Passive Vertical Scroll Reaction Layer */}
                <div
                  ref={(el) => {
                    scrollParallaxRefs.current[idx] = el;
                  }}
                  data-testid={`mobile-scroll-media-${slide.id}`}
                  className="mobile-scroll-parallax absolute inset-0"
                >
                  {/* Direct rAF Horizontal Drag & Directional Exit Layer */}
                  <div
                    ref={(el) => {
                      dragMediaRefs.current[idx] = el;
                    }}
                    data-testid={`mobile-drag-media-${slide.id}`}
                    className="absolute inset-0"
                  >
                    {/* Tactile Physical Hold/Pause Recoil Wrapper (GPU transform only, never alters copy) */}
                    <div
                      data-testid={`mobile-tactile-media-${slide.id}`}
                      style={mediaTouchStyle}
                      className="absolute inset-0 transition-transform duration-[160ms] ease-out"
                    >
                      {/* Incoming GPU Scale/Slide Entrance */}
                      <div
                        key={isActive ? `enter-${slide.id}-${enterEpoch}` : `rest-${slide.id}`}
                        className={`absolute inset-0 ${enterAnimClass}`}
                      >
                        {/* Gentle GPU Breathing-Hold once settled on poster */}
                        <div
                          data-breathing={isBreathing ? 'true' : 'false'}
                          className={`absolute inset-0 ${isBreathing ? 'breathing-hold' : ''}`}
                        >
                          {/* Vertical Framing Lift Layer */}
                          <div
                            data-testid={`mobile-lift-layer-${slide.id}`}
                            data-lift-pct={slide.liftPct}
                            style={{ transform: `translate3d(0, ${slide.liftPct}%, 0)` }}
                            className="absolute inset-0"
                          >
                            {/* Permanent Crisp WebP Poster Layer */}
                            {shouldMountPoster && !isImageFailed ? (
                              <img
                                src={posterUrl}
                                alt={slide.imageAlt}
                                referrerPolicy="no-referrer"
                                decoding="async"
                                loading={idx === 0 ? 'eager' : 'lazy'}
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
                            ) : isImageFailed ? (
                              <div
                                aria-hidden="true"
                                className="absolute inset-0 bg-[radial-gradient(ellipse_75%_55%_at_50%_42%,#1E2026_0%,#0D0E10_76%)]"
                              />
                            ) : null}

                            {/* Discreet radial light pulse if autoplay blocked or Save-Data awaits first tap */}
                            {showPosterUnlockPulse ? (
                              <div
                                aria-hidden="true"
                                data-testid={`mobile-poster-pulse-${slide.id}`}
                                className="poster-unlock-pulse pointer-events-none absolute inset-0"
                              />
                            ) : null}

                            {/* Strictly Single Active-Only One-Shot Cloudinary Video Layer */}
                            {shouldMountVideo && videoUrl ? (
                              <SingleHeroVideo
                                key={`${slide.id}-${playEpochs[idx] ?? 0}`}
                                slideId={slide.id}
                                slideIndex={idx}
                                videoUrl={videoUrl}
                                objectPositionClass={slide.objectPositionClass}
                                canPlaySlide={canPlaySlide}
                                isPlaying={isPlaying}
                                isEnded={isEnded}
                                isVideoVisible={isVideoVisible}
                                videoRef={activeVideoRef}
                                onCanPlay={(vid) => {
                                  if (!canPlaySlide) return;
                                  if (vid.paused) {
                                    safePlayVideo(vid, idx, epochRef.current);
                                  }
                                }}
                                onPlaying={(vid) => {
                                  setPlayingSlides((prev) =>
                                    prev[idx] ? prev : { ...prev, [idx]: true }
                                  );
                                  const capturedEpoch = epochRef.current;
                                  if (
                                    canPlaySlide &&
                                    !vid.paused &&
                                    !vid.ended &&
                                    progressRafRef.current === 0
                                  ) {
                                    const step = () => {
                                      progressRafRef.current = 0;
                                      const currentVid = activeVideoRef.current;
                                      if (
                                        !currentVid ||
                                        epochRef.current !== capturedEpoch ||
                                        activeIndexRef.current !== idx ||
                                        currentVid.paused ||
                                        currentVid.ended
                                      ) {
                                        return;
                                      }
                                      const dur = resolveVideoDurationSec(currentVid.duration, idx);
                                      setProgressScaleX(computeVideoProgress(currentVid.currentTime, dur));
                                      progressRafRef.current = window.requestAnimationFrame(step);
                                    };
                                    progressRafRef.current = window.requestAnimationFrame(step);
                                  }
                                }}
                                onPause={() => {
                                  stopProgressRaf();
                                  const vid = activeVideoRef.current;
                                  if (vid) {
                                    const dur = resolveVideoDurationSec(vid.duration, idx);
                                    setProgressScaleX(computeVideoProgress(vid.currentTime, dur));
                                  }
                                }}
                                onTimeUpdate={(vid) => {
                                  // Early smooth exit (~0.35s) on 01 Smartphones so final rear-camera frame never lingers
                                  const capturedEpoch = epochRef.current;
                                  const epochKey = `${idx}:${playEpochsRef.current[idx] ?? 0}:${capturedEpoch}`;
                                  if (
                                    idx === 0 &&
                                    earlyAdvanceKeyRef.current !== epochKey &&
                                    Number.isFinite(vid.duration) &&
                                    vid.duration > 1.5 &&
                                    vid.duration - vid.currentTime <= EARLY_SMARTPHONES_EXIT_SEC &&
                                    !pausedByUserRef.current[idx] &&
                                    holdingSlideRef.current !== idx &&
                                    isHeroInViewRef.current &&
                                    !isTabHiddenRef.current
                                  ) {
                                    earlyAdvanceKeyRef.current = epochKey;
                                    stopProgressRaf();
                                    setProgressScaleX(1);
                                    setEndedSlides((prev) =>
                                      prev[idx] ? prev : { ...prev, [idx]: true }
                                    );
                                    clearAdvanceTimer();
                                    advanceTimerRef.current = window.setTimeout(() => {
                                      advanceTimerRef.current = null;
                                      if (
                                        epochRef.current === capturedEpoch &&
                                        activeIndexRef.current === idx &&
                                        !pausedByUserRef.current[idx] &&
                                        holdingSlideRef.current !== idx &&
                                        isHeroInViewRef.current &&
                                        !isTabHiddenRef.current
                                      ) {
                                        selectChapter(1, {
                                          unlockSaveData: false,
                                          triggerEnterAnim: true,
                                          direction: 0,
                                          debounceMount: false,
                                        });
                                      }
                                    }, AUTO_ADVANCE_DELAY_MS);
                                  }
                                }}
                                onEnded={() => {
                                  const capturedEpoch = epochRef.current;
                                  const epochKey = `${idx}:${playEpochsRef.current[idx] ?? 0}:${capturedEpoch}`;
                                  if (earlyAdvanceKeyRef.current === epochKey) return;
                                  earlyAdvanceKeyRef.current = epochKey;
                                  stopProgressRaf();
                                  setProgressScaleX(1);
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
                                        epochRef.current === capturedEpoch &&
                                        activeIndexRef.current === idx &&
                                        !pausedByUserRef.current[idx] &&
                                        holdingSlideRef.current !== idx &&
                                        isHeroInViewRef.current &&
                                        !isTabHiddenRef.current
                                      ) {
                                        selectChapter(idx + 1, {
                                          unlockSaveData: false,
                                          triggerEnterAnim: true,
                                          direction: 0,
                                          debounceMount: false,
                                        });
                                      }
                                    }, AUTO_ADVANCE_DELAY_MS);
                                  }
                                }}
                                onError={() => {
                                  stopProgressRaf();
                                  setFailedSlides((prev) =>
                                    prev[idx] ? prev : { ...prev, [idx]: true }
                                  );
                                }}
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
              </div>

              {/* GPU-composited Hold/Pause #0D0E10 Dim Overlay (replaces heavy filter: brightness) */}
              <div
                aria-hidden="true"
                data-testid={`mobile-hold-scrim-${slide.id}`}
                style={{ opacity: isHolding ? 0.14 : isPausedByUser ? 0.06 : 0 }}
                className="pointer-events-none absolute inset-0 z-[5] bg-[#0D0E10] transition-opacity duration-[160ms] ease-out"
              />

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

              {/* Scroll-linked Obsidian Depth Scrim (opacity 0 -> 0.38 below z-20 static copy) */}
              <div
                ref={(el) => {
                  scrollScrimRefs.current[idx] = el;
                }}
                data-testid={`mobile-scroll-scrim-${slide.id}`}
                aria-hidden="true"
                style={{ opacity: 0 }}
                className="pointer-events-none absolute inset-0 z-[15] bg-[#0D0E10]"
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
                      className="pointer-events-auto group quem-somos-btn min-h-[44px] pr-2 inline-flex items-center gap-1.5 font-sans text-[12.5px] font-normal whitespace-nowrap shrink-0 focus-ivory cursor-pointer"
                    >
                      <span>Quem somos</span>
                      <ArrowDown
                        className="quem-somos-arrow w-3.5 h-3.5 text-current"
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

        {/* Minimal 44px Circular Play/Pause Indicator Centered on Media Zone */}
        <div
          aria-hidden="true"
          data-testid="mobile-playback-indicator"
          data-indicator-state={indicatorState}
          className="pointer-events-none absolute left-1/2 top-[42%] -translate-x-1/2 -translate-y-1/2 z-[18]"
        >
          {indicatorState === 'paused' ? (
            <div className="w-11 h-11 rounded-full bg-[#0D0E10]/55 border border-white/18 text-[#F8F8F6] opacity-75 flex items-center justify-center transition-opacity duration-150">
              <Pause className="w-4 h-4 fill-current" strokeWidth={1.8} />
            </div>
          ) : indicatorState === 'resuming' ? (
            <div
              key={`resume-${resumeBadgeEpoch}`}
              className="mobile-badge-fade-out w-11 h-11 rounded-full bg-[#0D0E10]/55 border border-white/18 text-[#F8F8F6] flex items-center justify-center"
            >
              <Play className="w-4 h-4 fill-current translate-x-[1px]" strokeWidth={1.8} />
            </div>
          ) : null}
        </div>

        {/* Single 2px Bottom Magenta Progress Hairline Driven by rAF scaleX */}
        <div
          aria-hidden="true"
          data-testid="mobile-progress-track"
          data-visible={showProgressBar ? 'true' : 'false'}
          className={`pointer-events-none absolute bottom-0 inset-x-0 z-30 h-[2px] bg-white/10 transition-opacity duration-300 ${
            showProgressBar ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <div
            ref={progressBarRef}
            data-testid="mobile-progress-fill"
            style={{ transform: 'scaleX(0)', transformOrigin: 'left center' }}
            className="w-full h-full bg-[#D91B7A]"
          />
        </div>
      </div>
    </section>
  );
});
