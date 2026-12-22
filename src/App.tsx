import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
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
import { ContinuousShowcase } from './components/ContinuousShowcase';
import { EditorialSections } from './components/EditorialSections';
import { ClosingChapter } from './components/ClosingChapter';
import { VipAccessModal } from './components/VipAccessModal';
import { IntroLoader } from './components/IntroLoader';

gsap.registerPlugin(ScrollTrigger);
// Mobile URL-bar show/hide fires resize events constantly; layout uses svh units, so ignore them
ScrollTrigger.config({ ignoreMobileResize: true });

export default function App() {
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [isEditorialActive, setIsEditorialActive] = useState<boolean>(false);
  const [isVipModalOpen, setIsVipModalOpen] = useState<boolean>(false);
  const [reducedMotion, setReducedMotion] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1440
  );
  const [mouseWheelDetected, setMouseWheelDetected] = useState<boolean>(false);

  const lenisRef = useRef<Lenis | null>(null);
  const editorialRef = useRef<HTMLDivElement | null>(null);
  const pendingWheelDeltaRef = useRef<number>(0);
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
        ScrollTrigger.refresh();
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

  const isMobileLayout = viewportWidth < 1024;
  const smoothWheelEnabled =
    !reducedMotion && (adaptiveBudget.useSmoothWheel || mouseWheelDetected);

  // Attach global real-time input modality detector (mouse-wheel | trackpad | touch | keyboard)
  useEffect(() => {
    const unsubscribe = subscribeScrollInput();
    return unsubscribe;
  }, []);

  // On coarse-pointer mobile viewports (e.g. mobile browser with USB/BT mouse or DevTools mobile mode),
  // keep zero Lenis overhead for pure finger touch, and activate smooth wheel on the first real mouse-wheel spin
  useEffect(() => {
    if (smoothWheelEnabled || reducedMotion) return;

    let lastProbeWheelAt = 0;
    const onFirstMouseWheel = (e: WheelEvent) => {
      if (e.ctrlKey || isVipModalOpenRef.current) return;
      if (document.querySelector('[data-testid="nav-menu-overlay"]')) return;

      const now = performance.now();
      const interval = lastProbeWheelAt > 0 ? now - lastProbeWheelAt : 120;
      lastProbeWheelAt = now;
      const kind = classifyWheelInput(e.deltaY, e.deltaX, e.deltaMode, interval);
      if (kind !== 'mouse-wheel') return;

      const linePx =
        e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * window.innerHeight : e.deltaY;
      e.preventDefault();
      pendingWheelDeltaRef.current += linePx * (window.innerWidth < 1024 ? 0.68 : 0.9);
      setMouseWheelDetected(true);
    };

    window.addEventListener('wheel', onFirstMouseWheel, { passive: false });
    return () => {
      window.removeEventListener('wheel', onFirstMouseWheel);
    };
  }, [smoothWheelEnabled, reducedMotion]);

  // Run Lenis smoothing ONLY for discrete notched mouse wheels; trackpads & touch use native OS momentum
  useEffect(() => {
    if (!smoothWheelEnabled) {
      lenisRef.current?.destroy();
      lenisRef.current = null;
      ScrollTrigger.refresh();
      return;
    }

    let lastWheelAt = 0;
    const lenis = new Lenis({
      // Mobile viewport has shorter pixel story track than desktop monitors while physical mouse wheels
      // emit fixed 100-120px per notch — calibrate multiplier & glide duration specifically on mobile view
      duration: isMobileLayout ? 0.78 : 0.68,
      easing: (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
      wheelMultiplier: isMobileLayout ? 0.68 : 0.9,
      syncTouch: false,
      virtualScroll: ({ deltaX, deltaY, event }) => {
        if (event.type.includes('touch')) {
          // On hybrid touchscreens, let native 120Hz finger drag & momentum win unconditionally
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
        return true;
      },
    });
    lenisRef.current = lenis;

    if (pendingWheelDeltaRef.current !== 0) {
      const queued = pendingWheelDeltaRef.current;
      pendingWheelDeltaRef.current = 0;
      const maxScroll = Math.max(
        0,
        document.documentElement.scrollHeight - window.innerHeight
      );
      const targetY = Math.max(0, Math.min(maxScroll, window.scrollY + queued));
      lenis.scrollTo(targetY, {
        duration: isMobileLayout ? 0.78 : 0.68,
        easing: (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      });
    }

    lenis.on('scroll', ScrollTrigger.update);

    const onTick = (time: number) => {
      lenis.raf(time * 1000);
    };
    gsap.ticker.add(onTick);
    gsap.ticker.lagSmoothing(0);

    // Coordinate keyboard navigation so Arrow/Page/Space/Home/End never fight Lenis momentum
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      if (isVipModalOpen) return;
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
    };

    window.addEventListener('keydown', onKeyDown);
    ScrollTrigger.refresh();

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      gsap.ticker.remove(onTick);
      lenis.destroy();
      lenisRef.current = null;
    };
  }, [smoothWheelEnabled, isMobileLayout, isVipModalOpen, reducedMotion]);

  const handleBecomeActive = useCallback((idx: number) => {
    setActiveIndex((prev) => (prev === idx ? prev : idx));
  }, []);

  const handleScrollToSection = useCallback(
    (targetId: string) => {
      const target = document.getElementById(targetId);
      if (!target) return;

      if (lenisRef.current && !reducedMotion) {
        lenisRef.current.scrollTo(target, { offset: 0, duration: 0.85 });
      } else {
        target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
      }
    },
    [reducedMotion]
  );

  const handleScrollToChapter = useCallback(
    (chapterId: ChapterId) => {
      handleScrollToSection(chapterId);
    },
    [handleScrollToSection]
  );

  const handleScrollToStart = useCallback(() => {
    if (lenisRef.current && !reducedMotion) {
      lenisRef.current.scrollTo(0, { duration: 0.9 });
    } else {
      window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
    }
  }, [reducedMotion]);

  const [isPastShowcase, setIsPastShowcase] = useState<boolean>(false);
  const [isOverLightEditorial, setIsOverLightEditorial] = useState<boolean>(false);
  const [isOutsideVideoHeroes, setIsOutsideVideoHeroes] = useState<boolean>(false);

  // Detect when the light #F8F8F6 editorial block enters & crosses under the fixed header
  useEffect(() => {
    const el = editorialRef.current;
    if (!el) return;

    const headerBandY = 52;
    const syncFromRect = (rect: DOMRectReadOnly) => {
      const vh = window.innerHeight || 844;
      setIsPastShowcase(rect.top <= 84);
      setIsEditorialActive(rect.top <= 84 && rect.bottom > 160);
      setIsOverLightEditorial(rect.top <= headerBandY && rect.bottom > headerBandY);
      // Hide hero-video ProgressRail smoothly as soon as the editorial sheet rises across the screen
      // and keep it hidden across ALL of EditorialSections, Contacto, and Footer.
      setIsOutsideVideoHeroes(rect.top <= vh * 0.72);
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
  }, []);

  const isOverEditorial = isPastShowcase || activeIndex === 5;
  const hideProgressRail = isOutsideVideoHeroes || activeIndex === 5;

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

      {/* Fixed Right Vertical Progress Ruler — strictly scoped to video hero chapters (01–05) */}
      <ProgressRail
        activeIndex={activeIndex}
        isEditorialActive={isEditorialActive}
        isHidden={hideProgressRail}
        onSelectChapter={handleScrollToChapter}
      />

      {/* Single Continuous Cinema Showcase (01–05) -> Seamless Editorial Flow -> Conversion Finale (06) */}
      <main className="w-full max-w-full">
        <ContinuousShowcase
          reducedMotion={reducedMotion}
          budget={adaptiveBudget}
          hasSmoothWheel={smoothWheelEnabled}
          vipUrl={vipUrl}
          onActiveChapterChange={handleBecomeActive}
          onSelectTarget={handleScrollToSection}
        />

        <div ref={editorialRef} className="relative z-20 -mt-[100svh]">
          <EditorialSections
            enableReveals={adaptiveBudget.enableEditorialReveals}
            onSelectChapter={handleScrollToChapter}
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
