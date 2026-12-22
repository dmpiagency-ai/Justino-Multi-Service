import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { ArrowDown, ArrowUpRight, ChevronRight } from 'lucide-react';
import { MEDIA_CHAPTERS } from '../data/chapters';
import { resolveMediaAssetUrl } from '../config/media';
import { resolveChapterCtaUrl } from '../utils/scrolly';
import {
  MOBILE_HERO_SLIDES,
  clampSlideIndex,
  computeSlideIndexFromScroll,
  readConnectionSaveData,
  resolveSlideVideoLoadState,
  shouldPlaySlideVideo,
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
  const [readyVideos, setReadyVideos] = useState<Record<number, boolean>>({});
  const [failedVideos, setFailedVideos] = useState<Record<number, boolean>>({});
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const sectionRef = useRef<HTMLElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const slideRefs = useRef<Array<HTMLElement | null>>([]);
  const videoRefs = useRef<Array<HTMLVideoElement | null>>([]);
  const tabStripRef = useRef<HTMLDivElement | null>(null);
  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeIndexRef = useRef<number>(0);
  activeIndexRef.current = activeIndex;
  const failedVideosRef = useRef<Record<number, boolean>>(failedVideos);
  failedVideosRef.current = failedVideos;

  const allowVideo = !saveData && !reducedMotion;

  const markVideoReady = useCallback((idx: number) => {
    setReadyVideos((prev) => (prev[idx] ? prev : { ...prev, [idx]: true }));
  }, []);

  const markVideoFailed = useCallback((idx: number) => {
    setFailedVideos((prev) => (prev[idx] ? prev : { ...prev, [idx]: true }));
    setReadyVideos((prev) => (prev[idx] ? { ...prev, [idx]: false } : prev));
  }, []);

  const commitActiveIndex = useCallback(
    (nextIndex: number) => {
      const clamped = clampSlideIndex(nextIndex, MOBILE_HERO_SLIDES.length);
      if (activeIndexRef.current !== clamped) {
        activeIndexRef.current = clamped;
        setActiveIndex(clamped);
        onActiveChapterChange?.(clamped);
      }
    },
    [onActiveChapterChange]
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
        options?.instant || reducedMotion ? 'auto' : 'smooth';
      track.scrollTo({
        left: clamped * slideWidth,
        behavior,
      });
    },
    [commitActiveIndex, reducedMotion]
  );

  useImperativeHandle(
    ref,
    () => ({
      selectSlide: (index: number, options?: { instant?: boolean }) => {
        scrollTrackToSlide(index, options);
      },
    }),
    [scrollTrackToSlide]
  );

  // Sync initial active chapter index with parent
  useEffect(() => {
    onActiveChapterChange?.(activeIndexRef.current);
  }, [onActiveChapterChange]);

  // Pause video whenever the browser tab is backgrounded and resume on return
  useEffect(() => {
    const onVisibilityChange = () => {
      setIsTabHidden(document.hidden);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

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
        setIsHeroInView(Boolean(entry?.isIntersecting));
      },
      { threshold: 0.25 }
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, []);

  // Sync activeIndex via IntersectionObserver on the horizontal snap rail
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

  // Passive rAF scroll listener keeps activeIndex synced on fast flicks and programmatic jumps
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    let rafId = 0;
    const onScroll = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        const idx = computeSlideIndexFromScroll(
          track.scrollLeft,
          track.clientWidth,
          MOBILE_HERO_SLIDES.length
        );
        commitActiveIndex(idx);
      });
    };

    track.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      track.removeEventListener('scroll', onScroll);
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, [commitActiveIndex]);

  // Keep active category label softly centered inside the compact horizontal tab strip (horizontal-only)
  useEffect(() => {
    const strip = tabStripRef.current;
    const activeBtn = tabButtonRefs.current[activeIndex];
    if (!strip || !activeBtn) return;

    const targetLeft =
      activeBtn.offsetLeft - (strip.clientWidth - activeBtn.clientWidth) * 0.5;
    const maxScroll = Math.max(0, strip.scrollWidth - strip.clientWidth);
    const clampedLeft = Math.max(0, Math.min(maxScroll, targetLeft));

    strip.scrollTo({
      left: clampedLeft,
      behavior: reducedMotion ? 'auto' : 'smooth',
    });
  }, [activeIndex, reducedMotion]);

  // Strict single-video playback controller:
  // ONLY the active slide plays (when in view, foreground tab, motion ok, saveData off).
  // All other videos pause immediately; distant slides (>1 away) reset readiness so re-entry stays flash-free.
  useEffect(() => {
    const staleReadyIndices: number[] = [];

    for (let i = 0; i < MOBILE_HERO_SLIDES.length; i++) {
      const video = videoRefs.current[i];
      if (!video) continue;

      const loadState = resolveSlideVideoLoadState(i, activeIndex, { allowVideo });
      const shouldPlay =
        shouldPlaySlideVideo({
          slideIndex: i,
          activeIndex,
          isHeroInView,
          isTabHidden,
          prefersReducedMotion: reducedMotion,
          saveData,
        }) &&
        loadState.shouldAttachSrc &&
        !failedVideosRef.current[i];

      if (shouldPlay) {
        video.muted = true;
        video.defaultMuted = true;
        if (video.readyState >= 2) {
          markVideoReady(i);
        }
        const playPromise = video.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch(() => {
            // Autoplay blocked (e.g. Low Power Mode): clean WebP poster remains visible
          });
        }
      } else {
        if (!video.paused) {
          video.pause();
        }
        if (!loadState.shouldAttachSrc) {
          staleReadyIndices.push(i);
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
  }, [activeIndex, allowVideo, isHeroInView, isTabHidden, reducedMotion, saveData, markVideoReady]);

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
      className="relative z-10 w-full h-[100svh] bg-[#0D0E10] overflow-x-clip select-none"
    >
      {/* Top Stories Segments + Compact Category Strip (strictly below TopBar + safe-area) */}
      <div
        data-testid="mobile-hero-nav"
        className="pointer-events-none absolute top-[calc(env(safe-area-inset-top)+68px)] inset-x-0 z-30 px-4 sm:px-6"
      >
        {/* 5 Tappable Story Segments (100% user-controlled, zero forced auto-jump fighting looping videos) */}
        <div
          role="tablist"
          aria-label="Categorias em destaque"
          className="flex items-center gap-1.5"
        >
          {MOBILE_HERO_SLIDES.map((slide, idx) => {
            const isActive = idx === activeIndex;
            return (
              <button
                key={`story-bar-${slide.id}`}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-controls={`mobile-slide-${slide.id}`}
                aria-label={`Ver ${slide.index} ${slide.shortLabel}`}
                data-testid={`mobile-story-bar-${slide.id}`}
                onClick={() => scrollTrackToSlide(idx)}
                className="pointer-events-auto flex-1 py-2.5 min-h-[28px] flex items-center cursor-pointer focus-ivory"
              >
                <span className="block w-full h-[2px] rounded-full bg-white/25 overflow-hidden">
                  {isActive ? (
                    <span
                      aria-hidden="true"
                      className="block w-full h-full bg-[#F8F8F6]"
                    />
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>

        {/* Compact Horizontal Short Labels Tracking the Active Slide */}
        <div
          ref={tabStripRef}
          className="pointer-events-auto -mx-4 px-5 sm:-mx-6 sm:px-7 flex items-center gap-3.5 overflow-x-auto no-scrollbar [mask-image:linear-gradient(to_right,transparent_0%,black_4%,black_93%,transparent_100%)]"
        >
          {MOBILE_HERO_SLIDES.map((slide, idx) => {
            const isActive = idx === activeIndex;
            return (
              <button
                key={`story-tab-${slide.id}`}
                ref={(el) => {
                  tabButtonRefs.current[idx] = el;
                }}
                type="button"
                aria-current={isActive ? 'true' : undefined}
                data-testid={`mobile-hero-tab-${slide.id}`}
                onClick={() => scrollTrackToSlide(idx)}
                className={`min-h-[34px] py-1 whitespace-nowrap shrink-0 inline-flex items-baseline gap-1.5 cursor-pointer focus-ivory transition-colors duration-150 ${
                  isActive
                    ? 'text-[#F8F8F6]'
                    : 'text-[#A1A6B3]/70 active:text-[#F8F8F6]'
                }`}
              >
                <span
                  className={`font-sans text-[11px] tabular-nums tracking-[0.06em] antialiased ${
                    isActive
                      ? 'text-[#D91B7A] font-medium'
                      : 'text-[#A1A6B3]/55 font-normal'
                  }`}
                >
                  {slide.index}
                </span>
                <span
                  className={`font-sans text-[12.5px] tracking-[0.01em] antialiased ${
                    isActive ? 'font-medium text-[#F8F8F6]' : 'font-normal'
                  }`}
                >
                  {slide.shortLabel}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Native 60/120Hz Horizontal Snap Track — zero preventDefault, vertical scroll passes straight through */}
      <div
        ref={trackRef}
        data-testid="mobile-hero-track"
        className="flex w-full h-full overflow-x-auto overflow-y-hidden snap-x snap-mandatory overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden touch-pan-x touch-pan-y"
      >
        {MOBILE_HERO_SLIDES.map((slide, idx) => {
          const chapter = MEDIA_CHAPTERS[slide.chapterIndex] ?? MEDIA_CHAPTERS[0];
          const ctaUrl = resolveChapterCtaUrl(chapter, vipUrl);
          const posterUrl = resolveMediaAssetUrl(slide.imagePath);
          const videoUrl = chapter.mobileVideoUrl;
          const loadState = resolveSlideVideoLoadState(idx, activeIndex, {
            allowVideo: allowVideo && Boolean(videoUrl),
          });
          const isVideoReady = Boolean(readyVideos[idx]);
          const isVideoFailed = Boolean(failedVideos[idx]);
          const isVideoVisible =
            loadState.shouldAttachSrc && isVideoReady && !isVideoFailed && allowVideo;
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

              {/* On-Demand Cloudinary H.264 Video Layer (attached strictly within +/-1 of activeIndex) */}
              <video
                ref={(el) => {
                  videoRefs.current[idx] = el;
                }}
                src={loadState.shouldAttachSrc ? videoUrl : undefined}
                preload={loadState.preload}
                muted
                loop
                playsInline
                disablePictureInPicture
                disableRemotePlayback
                aria-hidden="true"
                data-testid={`mobile-video-${slide.id}`}
                data-video-ready={isVideoReady ? 'true' : 'false'}
                data-video-preload={loadState.preload}
                onLoadedData={(e) => {
                  if (e.currentTarget.readyState >= 2) {
                    markVideoReady(idx);
                  }
                }}
                onPlaying={() => markVideoReady(idx)}
                onError={() => {
                  if (loadState.shouldAttachSrc) {
                    markVideoFailed(idx);
                  }
                }}
                className={`absolute inset-0 w-full h-full object-cover ${slide.objectPositionClass} pointer-events-none transition-opacity duration-300 ease-out ${
                  isVideoVisible ? 'opacity-100' : 'opacity-0'
                }`}
              />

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

              {/* Editorial Copy + Primary Magenta CTA + Discreet Swipe / Downward Cue */}
              <div className="relative z-20 w-full h-full flex flex-col justify-end px-5 sm:px-8 pb-[max(3.75rem,calc(env(safe-area-inset-bottom)+2.75rem))] box-border">
                <div className="max-w-lg">
                  <div className="flex items-end justify-between gap-3">
                    <h2 className="font-display font-bold uppercase text-[clamp(1.85rem,8vw,2.45rem)] leading-[1.04] tracking-[0.055em] text-[#F8F8F6] [text-wrap:balance] antialiased">
                      <span>{chapter.title}</span>
                      <span className="text-[#D91B7A] tracking-normal">.</span>
                    </h2>

                    {nextSlide ? (
                      <button
                        type="button"
                        onClick={() => scrollTrackToSlide(idx + 1)}
                        aria-label={`Próxima categoria: ${nextSlide.shortLabel}`}
                        className="min-h-[36px] -mb-0.5 pl-2 inline-flex items-center gap-0.5 font-sans text-[12px] font-normal text-[#A1A6B3]/85 active:text-[#F8F8F6] whitespace-nowrap shrink-0 touch-press focus-ivory cursor-pointer"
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
                      slide.isCompactBody
                        ? 'mt-2 font-sans text-[14px] leading-[1.4] tracking-[0.005em] font-normal text-[#A1A6B3] max-w-[36ch] [text-wrap:pretty] antialiased'
                        : 'mt-2 font-sans text-[15px] leading-[1.45] tracking-[0.005em] font-normal text-[#A1A6B3] max-w-[34ch] [text-wrap:pretty] antialiased'
                    }
                  >
                    {slide.taglineBefore}
                    <span className="font-medium text-[#F8F8F6]">
                      {slide.taglineHighlight}
                    </span>
                    {slide.taglineAfter}
                  </p>

                  <div className="mt-4 flex items-center justify-between gap-3">
                    <a
                      href={ctaUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid={`mobile-cta-${slide.id}`}
                      data-cta-target={chapter.ctaTarget}
                      className="btn-primary-solid min-h-[46px] px-5 rounded-full bg-[#D91B7A] active:bg-[#B81666] text-[#F8F8F6] font-display text-[14px] font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 focus-ivory shadow-[0_8px_24px_rgba(217,27,122,0.28)]"
                    >
                      <span>{chapter.inquiryLabel}</span>
                      <ArrowUpRight
                        className="w-4 h-4 shrink-0"
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                    </a>

                    <button
                      type="button"
                      data-testid={`mobile-scroll-down-${slide.id}`}
                      onClick={() => onScrollToSection('presenca')}
                      className="min-h-[44px] px-2 -mr-2 inline-flex items-center gap-1.5 font-sans text-[12.5px] font-normal text-[#A1A6B3] active:text-[#F8F8F6] whitespace-nowrap shrink-0 touch-press focus-ivory cursor-pointer"
                    >
                      <span>Quem somos</span>
                      <ArrowDown
                        className="w-3.5 h-3.5 text-[#A1A6B3]"
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                    </button>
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
