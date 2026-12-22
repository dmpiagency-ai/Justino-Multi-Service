import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Lenis from 'lenis';
import { type ChapterId } from './data/chapters';
import {
  classifyWheelInput,
  computeKeyboardScrollDelta,
  isScrollNavigationKey,
  resolveVipGroupUrl,
} from './utils/scrolly';
import { subscribeScrollInput } from './utils/scrollInput';
import { computeAdaptiveBudget, readBrowserDeviceSignals } from './utils/deviceTier';
import { TopBar } from './components/TopBar';
import { ProgressRail } from './components/ProgressRail';
import type { MobileHeroShowcaseHandle } from './components/MobileHeroShowcase';

const ContinuousShowcase = lazy(() =>
  import('./components/ContinuousShowcase').then((m) => ({ default: m.ContinuousShowcase }))
);
const MobileHeroShowcase = lazy(() =>
  import('./components/MobileHeroShowcase').then((m) => ({ default: m.MobileHeroShowcase }))
);
import { EditorialSections } from './components/EditorialSections';
import { ClosingChapter } from './components/ClosingChapter';
import { VipAccessModal } from './components/VipAccessModal';
import { IntroLoader } from './components/IntroLoader';
import { useIsDesktop } from './hooks/useIsDesktop';
import { resolveChapterIndexById } from './utils/mobileShowcase';


export default function App() {
  const isDesktop = useIsDesktop();
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [isEditorialActive, setIsEditorialActive] = useState<boolean>(false);
  const [isMobileVideoPaused, setIsMobileVideoPaused] = useState<boolean>(false);
  const [isVipModalOpen, setIsVipModalOpen] = useState<boolean>(false);
  const [reducedMotion, setReducedMotion] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1440
  );

  const lenisRef = useRef<Lenis | null>(null);
  const wakeLenisRef = useRef<() => void>(() => {});
  const editorialRef = useRef<HTMLDivElement | null>(null);
  const mobileShowcaseRef = useRef<MobileHeroShowcaseHandle | null>(null);
  const isVipModalOpenRef = useRef<boolean>(isVipModalOpen);
  isVipModalOpenRef.current = isVipModalOpen;

  const vipUrl = resolveVipGroupUrl({
    VITE_VIP_GROUP_URL: import.meta.env.VITE_VIP_GROUP_URL as string | undefined,
    NEXT_PUBLIC_VIP_GROUP_URL: (
      import.meta.env as Record<string, string | undefined>
    ).NEXT_PUBLIC_VIP_GROUP_URL,
  });

  // Track prefers-reduced-motion & viewport class changes dynamically
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    setReducedMotion(mq.matches);
    mq.addEventListener('change', onChange);

    let resizeTimer = 0;
    let lastW = window.innerWidth;
    let lastH = window.innerHeight;
    const onResize = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        const w = window.innerWidth;
        const h = window.innerHeight;
        // Skip address-bar collapse/expand jitter (width unchanged, small height delta):
        // a full ScrollTrigger.refresh() mid-scroll causes visible hitching on phones.
        if (w === lastW && Math.abs(h - lastH) < 160) return;
        lastW = w;
        lastH = h;
        setViewportWidth(w);
      }, 180);
    };
    window.addEventListener('resize', onResize, { passive: true });

    return () => {
      mq.removeEventListener('change', onChange);
      window.removeEventListener('resize', onResize);
      window.clearTimeout(resizeTimer);
    };
  }, []);

  // Compute real hardware + network adaptive budget (ultra | balanced | lite)
  const adaptiveBudget = useMemo(
    () =>
      computeAdaptiveBudget({
        ...readBrowserDeviceSignals(reducedMotion),
        viewportWidth,
      }),
    [reducedMotion, viewportWidth]
  );

  const isMobileLayout = !isDesktop;
  // Strictly 100% native OS scrolling on touch / coarse-pointer / mobile viewports:
  // Lenis is mounted ONLY on fine-pointer desktop screens and NEVER attaches wheel/touchmove preventDefault on mobile.
  const smoothWheelEnabled =
    !reducedMotion &&
    !isMobileLayout &&
    !adaptiveBudget.isCoarsePointer &&
    adaptiveBudget.useSmoothWheel;

  // Attach global real-time input modality detector (mouse-wheel | trackpad | touch | keyboard)
  useEffect(() => {
    const unsubscribe = subscribeScrollInput();
    return unsubscribe;
  }, []);

  // Run Lenis smoothing ONLY for discrete notched desktop mouse wheels; touch & mobile use 100% native scroll
  useEffect(() => {
    if (!smoothWheelEnabled) {
      if (lenisRef.current) {
        lenisRef.current.destroy();
        lenisRef.current = null;
      }
      return;
    }

    let lastWheelAt = 0;
    let lenisRafId = 0;
    let idleFrames = 0;
    const wakeLenis = () => {
      idleFrames = 0;
      if (lenisRafId === 0) {
        lenisRafId = window.requestAnimationFrame(onRaf);
      }
    };

    const lenis = new Lenis({
      duration: 0.68,
      easing: (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
      wheelMultiplier: 0.9,
      syncTouch: false,
      virtualScroll: ({ deltaX, deltaY, event }) => {
        if (event.type.includes('touch')) {
          lenis.reset();
          return false;
        }
        if (isVipModalOpenRef.current || document.querySelector('[data-testid="nav-menu-overlay"]')) {
          return false;
        }
        if (event instanceof WheelEvent) {
          if (event.ctrlKey) return false;
          const now = performance.now();
          const interval = lastWheelAt > 0 ? now - lastWheelAt : 120;
          lastWheelAt = now;
          const wheelKind = classifyWheelInput(deltaY, deltaX, event.deltaMode, interval);
          // Precision trackpads already have silky native OS inertia — bypass Lenis to prevent double-damping
          if (wheelKind === 'trackpad') {
            return false;
          }
        }
        wakeLenis();
        return true;
      },
    });
    lenisRef.current = lenis;
    wakeLenisRef.current = wakeLenis;

    function onRaf(time: number) {
      lenisRafId = 0;
      lenis.raf(time);
      const isMoving =
        Boolean(lenis.isScrolling) ||
        Math.abs(lenis.velocity) > 0.005 ||
        Math.abs(lenis.targetScroll - lenis.animatedScroll) > 0.1;
      if (isMoving) {
        idleFrames = 0;
        lenisRafId = window.requestAnimationFrame(onRaf);
      } else if (idleFrames < 3) {
        idleFrames += 1;
        lenisRafId = window.requestAnimationFrame(onRaf);
      }
    }

    // Coordinate keyboard navigation so Arrow/Page/Space/Home/End never fight Lenis momentum
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      if (isVipModalOpenRef.current) return;
      if (document.querySelector('[data-testid="nav-menu-overlay"]')) return;
      const target = e.target as HTMLElement | null;
      if (!isScrollNavigationKey(e.key, target?.tagName, Boolean(target?.isContentEditable))) {
        return;
      }

      // Skip Space activation when focused on a button or link
      if (
        (e.key === ' ' || e.key === 'Spacebar') &&
        target &&
        (target.tagName === 'BUTTON' || target.tagName === 'A' || target.getAttribute('role') === 'button')
      ) {
        return;
      }

      const maxScroll = Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight
      );
      const delta = computeKeyboardScrollDelta(
        e.key,
        e.shiftKey,
        window.innerHeight,
        window.scrollY,
        maxScroll
      );
      if (delta === 0) return;

      e.preventDefault();
      const targetY = Math.max(0, Math.min(maxScroll, window.scrollY + delta));
      const isJump = e.key === 'Home' || e.key === 'End';
      lenis.scrollTo(targetY, {
        duration: reducedMotion ? 0 : isJump ? 0.65 : e.key.startsWith('Arrow') ? 0.24 : 0.36,
        easing: (t: number) => 1 - Math.pow(1 - t, 3),
        immediate: reducedMotion,
        force: true,
      });
      wakeLenis();
    };

    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (lenisRafId !== 0) window.cancelAnimationFrame(lenisRafId);
      wakeLenisRef.current = () => {};
      lenis.destroy();
      lenisRef.current = null;
    };
  }, [smoothWheelEnabled, reducedMotion]);

  const handleBecomeActive = useCallback((idx: number) => {
    setActiveIndex((prev) => (prev === idx ? prev : idx));
  }, []);

  const handleScrollToSection = useCallback(
    (targetId: string) => {
      if (!isDesktop && targetId === 'smartphones') {
        window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
        return;
      }

      const target = document.getElementById(targetId);
      if (!target) return;

      if (lenisRef.current && !reducedMotion) {
        lenisRef.current.scrollTo(target, { offset: 0, duration: 0.85 });
        wakeLenisRef.current();
      } else {
        target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
      }
    },
    [isDesktop, reducedMotion]
  );

  const handleSelectMobileCategory = useCallback(
    (index: number) => {
      mobileShowcaseRef.current?.selectSlide(index, { instant: true });
      setActiveIndex(index);
      if (window.scrollY > 12) {
        const heroEl = document.getElementById('inicio');
        if (heroEl) {
          heroEl.scrollIntoView({
            behavior: reducedMotion ? 'auto' : 'smooth',
            block: 'start',
          });
        } else {
          window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
        }
      }
    },
    [reducedMotion]
  );

  const handleScrollToChapter = useCallback(
    (chapterId: ChapterId) => {
      if (!isDesktop) {
        const idx = resolveChapterIndexById(chapterId);
        if (idx >= 0) {
          handleSelectMobileCategory(idx);
          return;
        }
      }
      handleScrollToSection(chapterId);
    },
    [isDesktop, handleSelectMobileCategory, handleScrollToSection]
  );

  const handleScrollToStart = useCallback(() => {
    if (lenisRef.current && !reducedMotion) {
      lenisRef.current.scrollTo(0, { duration: 0.9 });
      wakeLenisRef.current();
    } else {
      window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
    }
  }, [reducedMotion]);

  const [isPastShowcase, setIsPastShowcase] = useState<boolean>(false);
  const [isOverLightEditorial, setIsOverLightEditorial] = useState<boolean>(false);
  const [isRailOverLight, setIsRailOverLight] = useState<boolean>(false);
  const [isOutsideVideoHeroes, setIsOutsideVideoHeroes] = useState<boolean>(false);
  const surfaceRef = useRef({
    pastShowcase: false,
    editorialActive: false,
    overLightEditorial: false,
    railOverLight: false,
    outsideVideoHeroes: false,
  });

  // Detect when the light #F8F8F6 editorial block enters & crosses under the fixed header
  // Updates React state ONLY when a discrete threshold boolean actually flips.
  useEffect(() => {
    const el = editorialRef.current;
    if (!el) return;

    const headerBandY = 52;
    const syncFromRect = (rect: DOMRectReadOnly) => {
      const vh = window.innerHeight || 844;
      const nextPast = rect.top <= 84;
      const nextEdActive = rect.top <= 84 && rect.bottom > 160;
      const nextLight = rect.top <= headerBandY && rect.bottom > headerBandY;
      const nextRailLight = rect.top <= vh * 0.44 && rect.bottom > vh * 0.3;
      const nextOutside = isDesktop ? rect.top <= vh * 0.72 : rect.top <= vh * 0.86;
      const prev = surfaceRef.current;

      if (prev.pastShowcase !== nextPast) {
        prev.pastShowcase = nextPast;
        setIsPastShowcase(nextPast);
      }
      if (prev.editorialActive !== nextEdActive) {
        prev.editorialActive = nextEdActive;
        setIsEditorialActive(nextEdActive);
      }
      if (prev.overLightEditorial !== nextLight) {
        prev.overLightEditorial = nextLight;
        setIsOverLightEditorial(nextLight);
      }
      if (prev.railOverLight !== nextRailLight) {
        prev.railOverLight = nextRailLight;
        setIsRailOverLight(nextRailLight);
      }
      if (prev.outsideVideoHeroes !== nextOutside) {
        prev.outsideVideoHeroes = nextOutside;
        setIsOutsideVideoHeroes(nextOutside);
      }
    };

    let pendingRaf = 0;
    let isNearEditorial = false;
    const syncSurface = () => {
      if (!isNearEditorial || pendingRaf !== 0) return;
      pendingRaf = window.requestAnimationFrame(() => {
        pendingRaf = 0;
        syncFromRect(el.getBoundingClientRect());
      });
    };

    const proximityObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        isNearEditorial = entry.isIntersecting;
        syncFromRect(entry.boundingClientRect);
      },
      {
        // Only run per-frame scroll rect checks when within 120% viewport height of #presenca
        rootMargin: '120% 0px 120% 0px',
        threshold: 0,
      }
    );
    proximityObserver.observe(el);

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        syncFromRect(entry.boundingClientRect);
      },
      {
        // Observe the top header band cleanly with identical threshold math
        rootMargin: '-12px 0px -88% 0px',
        threshold: [0, 0.02, 0.05],
      }
    );
    observer.observe(el);

    syncFromRect(el.getBoundingClientRect());
    window.addEventListener('scroll', syncSurface, { passive: true });
    window.addEventListener('resize', syncSurface, { passive: true });
    return () => {
      if (pendingRaf !== 0) window.cancelAnimationFrame(pendingRaf);
      proximityObserver.disconnect();
      observer.disconnect();
      window.removeEventListener('scroll', syncSurface);
      window.removeEventListener('resize', syncSurface);
    };
  }, [isDesktop]);

  const isOverEditorial = isPastShowcase || activeIndex === 5;
  const hideProgressRail =
    isOutsideVideoHeroes || activeIndex === 5 || (!isDesktop && isVipModalOpen);

  return (
    <div className="relative w-full min-h-[100svh] overflow-x-clip bg-canvas-dark text-ivory">
      {/* Studio Opening Brand Mark & Preloader Curtain */}
      <IntroLoader reducedMotion={reducedMotion} />

      <h1 className="sr-only">
        Justino Multi-Service — Loja física de smartphones, computadores e acessórios na Cidade de Maputo, com Grupo VIP para TVs, gaming, eletrodomésticos, viaturas e casas
      </h1>

      {/* Modern Floating Glass TopBar + Animated Full-Screen Menu */}
      <TopBar
        isOverEditorial={isOverEditorial}
        isOverLightEditorial={isOverLightEditorial}
        onOpenVipModal={() => setIsVipModalOpen(true)}
        onScrollToSection={handleScrollToSection}
        onScrollToStart={handleScrollToStart}
      />

      {/* Fixed Right Vertical Progress Ruler — classic vertical bars for hero chapters (01–05) */}
      <ProgressRail
        activeIndex={activeIndex}
        isEditorialActive={isDesktop ? isEditorialActive : isRailOverLight}
        isHidden={hideProgressRail}
        isMobile={!isDesktop}
        isPaused={!isDesktop && isMobileVideoPaused}
        onSelectChapter={handleScrollToChapter}
      />

      {/* Desktop: Continuous Canvas Showcase (01–05) | Mobile/Tablet: 100svh Pocket Showcase */}
      <main className="w-full max-w-full">
        <Suspense
          fallback={
            <div
              aria-hidden="true"
              className="relative z-10 w-full h-[100svh] bg-[#0D0E10]"
            />
          }
        >
          {isDesktop ? (
            <ContinuousShowcase
              reducedMotion={reducedMotion}
              budget={adaptiveBudget}
              hasSmoothWheel={smoothWheelEnabled}
              vipUrl={vipUrl}
              onActiveChapterChange={handleBecomeActive}
              onSelectTarget={handleScrollToSection}
            />
          ) : (
            <MobileHeroShowcase
              ref={mobileShowcaseRef}
              vipUrl={vipUrl}
              reducedMotion={reducedMotion}
              onActiveChapterChange={handleBecomeActive}
              onPausedChange={setIsMobileVideoPaused}
              onScrollToSection={handleScrollToSection}
            />
          )}
        </Suspense>

        <div ref={editorialRef} className="relative z-20 mt-px lg:-mt-[100svh]">
          <EditorialSections
            enableReveals={adaptiveBudget.enableEditorialReveals}
            activeIndex={activeIndex}
            onSelectChapter={handleScrollToChapter}
            onSelectCategory={!isDesktop ? handleSelectMobileCategory : undefined}
          />
        </div>

        <ClosingChapter
          enableReveals={adaptiveBudget.enableEditorialReveals}
          onOpenVipModal={() => setIsVipModalOpen(true)}
          onBecomeActive={handleBecomeActive}
        />
      </main>

      {/* Exclusive VIP Access Modal routing directly to official WhatsApp Grupo VIP */}
      <VipAccessModal
        isOpen={isVipModalOpen}
        vipUrl={vipUrl}
        onClose={() => setIsVipModalOpen(false)}
      />
    </div>
  );
}
