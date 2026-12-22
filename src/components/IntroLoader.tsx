import { useEffect, useState } from 'react';
import { BrandLogo } from './BrandLogo';

interface IntroLoaderProps {
  reducedMotion: boolean;
  onComplete?: () => void;
}

type LoaderPhase = 'entering' | 'exiting' | 'done';

/**
 * Full-screen studio opening curtain featuring the animated JustinoMark & BrandLogo.
 * Syncs with document fonts + minimum choreography beat, then lifts smoothly to reveal
 * the live hero canvas. Supports ?autostart=1 to skip immediately.
 */
export function IntroLoader({ reducedMotion, onComplete }: IntroLoaderProps) {
  const [phase, setPhase] = useState<LoaderPhase>(() => {
    if (typeof window === 'undefined') return 'done';
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') return 'done';
    return 'entering';
  });

  useEffect(() => {
    if (phase === 'done') {
      onComplete?.();
      return;
    }

    let cancelled = false;
    let exitTimer: number | null = null;
    let doneTimer: number | null = null;

    const minDisplayMs = reducedMotion ? 180 : 560;
    const exitDurationMs = reducedMotion ? 180 : 380;
    const startTime = performance.now();

    const triggerExit = () => {
      if (cancelled) return;
      const elapsed = performance.now() - startTime;
      const remaining = Math.max(0, minDisplayMs - elapsed);

      exitTimer = window.setTimeout(() => {
        if (cancelled) return;
        setPhase('exiting');
        doneTimer = window.setTimeout(() => {
          if (cancelled) return;
          setPhase('done');
          onComplete?.();
        }, exitDurationMs);
      }, remaining);
    };

    const fontsReady =
      typeof document !== 'undefined' && document.fonts?.ready
        ? document.fonts.ready.catch(() => undefined)
        : Promise.resolve();

    let maxWaitTimer: number | null = null;
    const maxWait = new Promise<void>((resolve) => {
      maxWaitTimer = window.setTimeout(resolve, 620);
    });

    void Promise.race([fontsReady, maxWait]).then(() => {
      if (maxWaitTimer !== null) {
        window.clearTimeout(maxWaitTimer);
        maxWaitTimer = null;
      }
      triggerExit();
    });

    return () => {
      cancelled = true;
      if (maxWaitTimer !== null) window.clearTimeout(maxWaitTimer);
      if (exitTimer !== null) window.clearTimeout(exitTimer);
      if (doneTimer !== null) window.clearTimeout(doneTimer);
    };
  }, [reducedMotion]);

  if (phase === 'done') return null;

  const isExiting = phase === 'exiting';

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="A carregar Justino Multi-Service"
      data-testid="intro-loader"
      data-phase={phase}
      className={`fixed inset-0 z-[100] bg-[#0D0E10] text-[#F8F8F6] flex flex-col items-center justify-center px-6 select-none will-change-transform ${
        isExiting
          ? 'intro-curtain-exit pointer-events-none'
          : 'pointer-events-auto'
      }`}
    >
      <div
        className={`relative z-10 flex flex-col items-center transition-[opacity,transform] duration-400 ease-[cubic-bezier(0.16,1,0.3,1)] ${
          isExiting ? 'opacity-0 -translate-y-4 scale-[0.97]' : 'opacity-100 translate-y-0 scale-100'
        }`}
      >
        <BrandLogo variant="full" tone="dark" animated={!reducedMotion} />

        {/* Minimalist hairline progress bar */}
        <div
          aria-hidden="true"
          className="mt-7 w-32 h-[2px] rounded-full bg-white/12 overflow-hidden"
        >
          <div className="intro-loader-bar h-full w-full rounded-full bg-gradient-to-r from-[#F8F8F6]/85 via-[#F8F8F6] to-[#D91B7A] will-change-transform" />
        </div>
      </div>
    </div>
  );
}
