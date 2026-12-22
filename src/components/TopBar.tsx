import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import {
  BRAND_INFO,
  TOP_NAV_LINKS,
} from '../data/chapters';
import {
  getScrollPhysicsProfile,
  isScrollNavigationKey,
  stepSpring1D,
} from '../utils/scrolly';
import { getScrollInputState, subscribeScrollInput } from '../utils/scrollInput';
import { BrandLogo } from './BrandLogo';

interface TopBarProps {
  isOverEditorial: boolean;
  isOverLightEditorial?: boolean;
  onOpenVipModal: () => void;
  onScrollToSection: (targetId: string) => void;
  onScrollToStart: () => void;
}

const MENU_SECTIONS: ReadonlyArray<{
  index: string;
  label: string;
  targetId: string;
}> = [
  { index: '01', label: 'Destaques', targetId: 'smartphones' },
  { index: '02', label: 'Sobre', targetId: 'presenca' },
  { index: '03', label: 'Como funciona', targetId: 'processo' },
  { index: '04', label: 'Dúvidas', targetId: 'duvidas' },
  { index: '05', label: 'Contacto', targetId: 'contacto' },
];

export function TopBar({
  isOverEditorial,
  isOverLightEditorial = false,
  onOpenVipModal,
  onScrollToSection,
  onScrollToStart,
}: TopBarProps) {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const isLightHeader = isOverLightEditorial && !isMenuOpen;

  const headerRef = useRef<HTMLElement | null>(null);
  const logoIslandRef = useRef<HTMLAnchorElement | null>(null);
  const navIslandRef = useRef<HTMLElement | null>(null);
  const menuIslandRef = useRef<HTMLButtonElement | null>(null);
  const isMenuOpenRef = useRef(isMenuOpen);
  isMenuOpenRef.current = isMenuOpen;

  // Impulse-driven elastic bounce spring physics (pure compositor transforms, 0 React re-renders).
  // Never locks shrunk while scrolling or holding: every burst, flick, or direction change injects
  // a clamped rubber impulse while the spring always rebounds straight back to full 1:1 rest.
  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const isCoarseOrMobile =
      typeof window !== 'undefined' &&
      (window.innerWidth < 1024 ||
        window.matchMedia?.('(pointer: coarse)').matches ||
        window.matchMedia?.('(hover: none)').matches);
    if (prefersReducedMotion || isCoarseOrMobile) return;

    let rafId: number | null = null;
    let lastTime = 0;
    let lastScrollY = window.scrollY;
    let lastScrollTime = performance.now();
    let lastTouchY = 0;
    let lastTouchTime = 0;
    let lastDirectImpulseTime = 0;
    let lastVel = 0; // px/ms signed
    let lastImpulseDir = 0;
    let isTouchActive = false;

    // Rest-seeking elastic oscillators (target is always 0 so the nav never gets stuck shrunk)
    let bounce = 0; // >0 = subtle elastic squash/widen, <0 = juicy rebound tall overshoot
    let bounceVel = 0;
    let driftY = 0; // signed vertical recoil in px
    let driftVel = 0;

    const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

    const applyTransforms = () => {
      const logo = logoIslandRef.current;
      const nav = navIslandRef.current;
      const menu = menuIslandRef.current;

      const b = clamp(bounce, -0.58, 0.92);
      const dy = clamp(driftY, -7.5, 7.5);

      // Volume-preserving elastic squash & stretch — never stays shrunk, keeps opacity crisp at 1
      const logoScaleX = 1 + b * 0.036;
      const logoScaleY = 1 - b * 0.052;
      const navScaleX = 1 + b * 0.032;
      const navScaleY = 1 - b * 0.046;
      const menuScaleX = 1 + b * 0.046;
      const menuScaleY = 1 - b * 0.046;

      if (logo) {
        logo.style.transform = `translate3d(0px, ${(dy * 0.92).toFixed(2)}px, 0) scale(${logoScaleX.toFixed(4)}, ${logoScaleY.toFixed(4)})`;
        logo.style.opacity = '1';
      }
      if (nav && !isMenuOpenRef.current) {
        nav.style.transform = `translate3d(0px, ${(dy * 1.1).toFixed(2)}px, 0) scale(${navScaleX.toFixed(4)}, ${navScaleY.toFixed(4)})`;
        nav.style.opacity = '1';
      }
      if (menu) {
        menu.style.transform = `translate3d(0px, ${(dy * 0.82).toFixed(2)}px, 0) scale(${menuScaleX.toFixed(4)}, ${menuScaleY.toFixed(4)})`;
        menu.style.opacity = '1';
      }
    };

    const resetVisualsToRest = () => {
      const logo = logoIslandRef.current;
      const nav = navIslandRef.current;
      const menu = menuIslandRef.current;
      if (logo) {
        logo.style.transform = 'translate3d(0px, 0px, 0) scale(1, 1)';
        logo.style.opacity = '1';
      }
      if (nav && !isMenuOpenRef.current) {
        nav.style.transform = 'translate3d(0px, 0px, 0) scale(1, 1)';
        nav.style.opacity = '1';
      }
      if (menu) {
        menu.style.transform = 'translate3d(0px, 0px, 0) scale(1, 1)';
        menu.style.opacity = '1';
      }
    };

    let lastPhysicsAttr: 'bouncing' | 'rest' = 'rest';

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.004, (now - lastTime) / 1000));
      lastTime = now;

      if (isMenuOpenRef.current) {
        bounce = 0;
        bounceVel = 0;
        driftY = 0;
        driftVel = 0;
        if (headerRef.current && lastPhysicsAttr !== 'rest') {
          lastPhysicsAttr = 'rest';
          headerRef.current.dataset.scrollPhysics = 'rest';
        }
        rafId = null;
        return;
      }

      const input = getScrollInputState();
      const profile = getScrollPhysicsProfile(input.modality, {
        isTouchDragging: input.isTouchDragging,
      });

      const nextBounce = stepSpring1D(
        { value: bounce, velocity: bounceVel },
        {
          target: 0,
          stiffness: profile.topBarStiffness,
          damping: profile.topBarDamping,
          dtSec: dt,
        }
      );
      bounce = nextBounce.value;
      bounceVel = nextBounce.velocity;

      const nextDrift = stepSpring1D(
        { value: driftY, velocity: driftVel },
        {
          target: 0,
          stiffness: Math.round(profile.topBarStiffness * 0.88),
          damping: Math.round(profile.topBarDamping * 0.94),
          dtSec: dt,
        }
      );
      driftY = nextDrift.value;
      driftVel = nextDrift.velocity;

      const active =
        Math.abs(bounce) > 0.012 ||
        Math.abs(bounceVel) > 0.15 ||
        Math.abs(driftY) > 0.08 ||
        Math.abs(driftVel) > 0.8;

      const nextPhysicsAttr: 'bouncing' | 'rest' = active ? 'bouncing' : 'rest';
      if (headerRef.current && nextPhysicsAttr !== lastPhysicsAttr) {
        lastPhysicsAttr = nextPhysicsAttr;
        headerRef.current.dataset.scrollPhysics = nextPhysicsAttr;
      }

      applyTransforms();

      if (!active) {
        bounce = 0;
        bounceVel = 0;
        driftY = 0;
        driftVel = 0;
        lastVel = 0;
        resetVisualsToRest();
        rafId = null;
        return;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    const ensureLoop = () => {
      if (rafId === null) {
        lastTime = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const injectImpulse = (signedStrength: number, scale = 1, isDirect = false) => {
      if (isMenuOpenRef.current) return;
      const profile = getScrollPhysicsProfile(getScrollInputState().modality, {
        isTouchDragging: isTouchActive,
      });
      const mag = Math.abs(signedStrength);
      if (mag < 0.05) return;
      const dir = signedStrength >= 0 ? 1 : -1;

      if (isDirect) {
        lastDirectImpulseTime = performance.now();
      }

      // Soft rubber resistance prevents runaway amplitude during rapid wheel spam
      const headroom = Math.max(0.28, 1 - Math.abs(bounce) * 0.5);
      const gain = profile.topBarMaxCompress * scale * headroom;

      // Direction reversal gets a slightly crisper recoil feel
      const reversalBoost = lastImpulseDir !== 0 && lastImpulseDir !== dir ? 1.18 : 1;
      lastImpulseDir = dir;

      // Calibrated from underdamped spring peak: x_peak ≈ v0 * 0.032 -> v0=22 gives ~0.70 bounce (~3% stretch)
      bounceVel = clamp(bounceVel + mag * 21.5 * gain * reversalBoost, -32, 32);
      driftVel = clamp(driftVel - dir * mag * 138 * gain * reversalBoost, -240, 240);
      ensureLoop();
    };

    const onScroll = () => {
      const now = performance.now();
      const y = window.scrollY;
      const dy = y - lastScrollY;
      const dtMs = Math.max(8, now - lastScrollTime);
      lastScrollY = y;
      lastScrollTime = now;

      if (Math.abs(dy) < 0.5) return;

      const instantVel = clamp(dy / dtMs, -4.5, 4.5);
      const prevVel = lastVel;
      const accel = instantVel - prevVel;
      lastVel = prevVel * 0.4 + instantVel * 0.6;

      // Skip redundant echoes right after a direct wheel/touch/keyboard impulse
      if (now - lastDirectImpulseTime < 140) return;

      // Bounce on acceleration spikes and direction flips (never held flat during steady cruise)
      const isDirectionFlip =
        (instantVel > 0.12 && prevVel < -0.12) || (instantVel < -0.12 && prevVel > 0.12);
      if (Math.abs(accel) > 0.28 || isDirectionFlip) {
        const strength = clamp(accel * 0.55 + instantVel * 0.18, -1.25, 1.25);
        injectImpulse(strength, 0.72, false);
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (isMenuOpenRef.current || e.ctrlKey) return;
      if (Math.abs(e.deltaY) < 2) return;
      const input = getScrollInputState();
      if (input.modality === 'trackpad') {
        // Trackpad fires at 60-120Hz: keep impulse delicate and silky
        const strength = clamp(e.deltaY / 120, -0.75, 0.75);
        injectImpulse(strength, 0.48, true);
      } else {
        // Notched mouse wheel: crisp single rubber bounce per click
        const strength = clamp(e.deltaY / 100, -1.25, 1.25);
        injectImpulse(strength, 1.0, true);
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (isMenuOpenRef.current) return;
      isTouchActive = true;
      const t = e.touches[0];
      lastTouchY = t ? t.clientY : 0;
      lastTouchTime = performance.now();
    };

    const onTouchMove = (e: TouchEvent) => {
      if (isMenuOpenRef.current || !isTouchActive) return;
      const t = e.touches[0];
      if (!t) return;
      const now = performance.now();
      const dtMs = Math.max(8, now - lastTouchTime);
      const dy = lastTouchY - t.clientY; // positive when dragging finger up (scrolling down)
      lastTouchY = t.clientY;
      lastTouchTime = now;

      if (Math.abs(dy) < 1.5) return;
      const vel = clamp(dy / dtMs, -3.5, 3.5);
      const prevVel = lastVel;
      const accel = vel - prevVel;
      lastVel = prevVel * 0.45 + vel * 0.55;
      if (Math.abs(accel) > 0.18) {
        injectImpulse(clamp(accel * 0.65 + vel * 0.16, -1.2, 1.2), 0.78, true);
      }
    };

    const onTouchEnd = () => {
      if (!isTouchActive) return;
      isTouchActive = false;
      // Subtle snap-back recoil if the user lifted mid-flick
      if (Math.abs(lastVel) > 0.25) {
        injectImpulse(clamp(-lastVel * 0.42, -0.85, 0.85), 0.7, true);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isMenuOpenRef.current || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (!isScrollNavigationKey(e.key, target?.tagName, Boolean(target?.isContentEditable))) {
        return;
      }
      const dir =
        e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Home' || (e.key === ' ' && e.shiftKey)
          ? -1
          : 1;
      const isJump = e.key === 'PageDown' || e.key === 'PageUp' || e.key === ' ' || e.key === 'Home' || e.key === 'End';
      injectImpulse(dir * (isJump ? 1.1 : 0.78), 0.95, true);
    };

    const unsubscribeInput = subscribeScrollInput();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });
    window.addEventListener('keydown', onKeyDown, { passive: true });

    return () => {
      unsubscribeInput();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
      window.removeEventListener('keydown', onKeyDown);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  // Immediately clear inline spring transforms when opening the menu overlay
  useEffect(() => {
    if (!isMenuOpen) return;
    if (logoIslandRef.current) {
      logoIslandRef.current.style.transform = 'translate3d(0px, 0px, 0) scale(1, 1)';
      logoIslandRef.current.style.opacity = '1';
    }
    if (navIslandRef.current) {
      navIslandRef.current.style.transform = '';
      navIslandRef.current.style.opacity = '';
    }
    if (menuIslandRef.current) {
      menuIslandRef.current.style.transform = 'translate3d(0px, 0px, 0) scale(1, 1)';
    }
  }, [isMenuOpen]);

  // Lock background scroll & support Escape key while the full-screen menu is open
  useEffect(() => {
    if (!isMenuOpen) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isMenuOpen]);

  const handleNavigate = (targetId: string) => {
    setIsMenuOpen(false);
    window.requestAnimationFrame(() => {
      if (targetId === 'smartphones') {
        onScrollToStart();
      } else {
        onScrollToSection(targetId);
      }
    });
  };

  const handleOpenVipFromMenu = () => {
    setIsMenuOpen(false);
    window.requestAnimationFrame(() => {
      onOpenVipModal();
    });
  };

  return (
    <>
      <header
        ref={headerRef}
        data-editorial-surface={isOverEditorial ? 'solid' : 'transparent'}
        data-header-theme={isLightHeader ? 'light' : 'dark'}
        data-menu-open={isMenuOpen ? 'true' : 'false'}
        data-scroll-physics="rest"
        className="fixed top-0 inset-x-0 z-50 px-3.5 sm:px-6 md:px-8 pt-3.5 md:pt-4 pointer-events-none"
      >
        <div className="max-w-[1400px] mx-auto flex items-center justify-between gap-3">
          {/* Island 1: Detached Logo Pill */}
          <a
            ref={logoIslandRef}
            href="#smartphones"
            onClick={(e) => {
              e.preventDefault();
              setIsMenuOpen(false);
              onScrollToStart();
            }}
            style={{ transformOrigin: 'left center' }}
            className={`pointer-events-auto h-[46px] md:h-[50px] px-4 sm:px-5 rounded-full inline-flex items-center whitespace-nowrap shrink-0 will-change-transform active:scale-[0.96] transition-[background-color,border-color,box-shadow,color,scale] duration-250 ${
              isMenuOpen
                ? 'bg-canvas-dark/75 backdrop-blur-xl touch-no-blur glass-pill-dark border border-white/14 shadow-[0_10px_30px_rgba(0,0,0,0.42)] focus-ivory'
                : isLightHeader
                  ? 'bg-[#F8F8F6]/90 backdrop-blur-md touch-no-blur border border-[#0D0E10]/10 shadow-[0_8px_24px_rgba(13,14,16,0.08)] focus-ink'
                  : isOverEditorial
                    ? 'bg-canvas-dark/86 backdrop-blur-xl touch-no-blur glass-pill-dark border border-white/16 shadow-[0_12px_34px_rgba(0,0,0,0.5)] focus-ivory'
                    : 'bg-canvas-dark/36 backdrop-blur-xl touch-no-blur glass-pill-dark border border-white/14 shadow-[0_8px_24px_rgba(0,0,0,0.28)] focus-ivory'
            }`}
          >
            <span className="inline-flex items-center gap-2 leading-none">
              <BrandLogo
                variant="compact"
                tone={isLightHeader ? 'light' : 'dark'}
                className="transition-colors duration-300"
              />
              <span
                className={`font-editorial-serif italic font-medium text-[12px] sm:text-[13px] md:text-[13.5px] tracking-[0.01em] pr-0.5 transition-colors duration-300 ${
                  isLightHeader ? 'text-[#5A5F6B]' : 'text-stone'
                }`}
              >
                Multi-Service
              </span>
            </span>
          </a>

          {/* Island 2: Detached Center Navigation Pill (Desktop) */}
          <nav
            ref={navIslandRef}
            aria-label="Secções principais"
            style={{ transformOrigin: 'center center' }}
            className={`hidden lg:flex items-center gap-6 xl:gap-7 h-[50px] px-6 rounded-full will-change-transform transition-[background-color,border-color,box-shadow,opacity,scale] duration-250 ${
              isMenuOpen
                ? 'opacity-0 pointer-events-none scale-[0.98]'
                : isLightHeader
                  ? 'opacity-100 pointer-events-auto bg-[#F8F8F6]/90 backdrop-blur-md touch-no-blur border border-[#0D0E10]/10 shadow-[0_8px_24px_rgba(13,14,16,0.08)]'
                  : isOverEditorial
                    ? 'opacity-100 pointer-events-auto bg-canvas-dark/86 backdrop-blur-xl touch-no-blur glass-pill-dark border border-white/16 shadow-[0_12px_34px_rgba(0,0,0,0.5)]'
                    : 'opacity-100 pointer-events-auto bg-canvas-dark/36 backdrop-blur-xl touch-no-blur glass-pill-dark border border-white/14 shadow-[0_8px_24px_rgba(0,0,0,0.28)]'
            }`}
          >
            {TOP_NAV_LINKS.map((link) => (
              <a
                key={link.id}
                href={`#${link.targetId}`}
                onClick={(e) => {
                  e.preventDefault();
                  onScrollToSection(link.targetId);
                }}
                className={`nav-link-modern py-1 font-sans text-[13.5px] font-medium whitespace-nowrap shrink-0 transition-colors duration-200 ${
                  isLightHeader
                    ? 'nav-link-light text-[#5A5F6B] hover:text-[#0D0E10] focus-ink'
                    : 'text-stone hover-ivory focus-ivory'
                }`}
              >
                {link.label}
              </a>
            ))}
            <a
              href="#contacto"
              onClick={(e) => {
                e.preventDefault();
                onScrollToSection('contacto');
              }}
              className={`nav-link-modern py-1 font-sans text-[13.5px] font-medium whitespace-nowrap shrink-0 transition-colors duration-200 ${
                isLightHeader
                  ? 'nav-link-light text-[#5A5F6B] hover:text-[#0D0E10] focus-ink'
                  : 'text-stone hover-ivory focus-ivory'
              }`}
            >
              Contacto
            </a>
          </nav>

          {/* Island 3: Standalone Contoured Animated Menu Icon Circle */}
          <button
            ref={menuIslandRef}
            type="button"
            data-testid="topbar-menu-toggle"
            data-open={isMenuOpen ? 'true' : 'false'}
            aria-expanded={isMenuOpen}
            aria-controls="site-nav-menu"
            aria-label={isMenuOpen ? 'Fechar menu' : 'Abrir menu'}
            onClick={() => setIsMenuOpen((prev) => !prev)}
            style={{ transformOrigin: 'right center' }}
            className={`menu-toggle-btn pointer-events-auto w-[46px] h-[46px] md:w-[50px] md:h-[50px] rounded-full inline-flex items-center justify-center shrink-0 will-change-transform cursor-pointer active:scale-[0.94] transition-[background-color,border-color,box-shadow,color,scale] duration-250 ${
              isMenuOpen
                ? 'bg-ivory text-canvas-dark border border-ivory shadow-[0_12px_32px_rgba(0,0,0,0.45)] focus-ivory'
                : isLightHeader
                  ? 'bg-[#0D0E10] text-[#F8F8F6] border border-[#0D0E10] shadow-[0_8px_22px_rgba(13,14,16,0.16)] hover:bg-[#0D0E10]/90 focus-ink'
                  : isOverEditorial
                    ? 'bg-canvas-dark/86 backdrop-blur-xl touch-no-blur glass-pill-dark text-ivory border border-white/24 shadow-[0_12px_34px_rgba(0,0,0,0.5)] hover:border-white/40 focus-ivory'
                    : 'bg-canvas-dark/36 backdrop-blur-xl touch-no-blur glass-pill-dark text-ivory border border-white/22 shadow-[0_8px_24px_rgba(0,0,0,0.28)] hover:border-white/40 focus-ivory'
            }`}
          >
            {/* Precision 2-line morphing icon -> X */}
            <span
              aria-hidden="true"
              className="relative w-4 h-4 inline-flex items-center justify-center shrink-0"
            >
              <span
                className={`menu-bar-top absolute w-4 h-[1.5px] rounded-full ${
                  isMenuOpen
                    ? 'bg-canvas-dark'
                    : isLightHeader
                      ? 'bg-[#F8F8F6]'
                      : 'bg-ivory'
                }`}
              />
              <span
                className={`menu-bar-bottom absolute w-4 h-[1.5px] rounded-full ${
                  isMenuOpen
                    ? 'bg-canvas-dark'
                    : isLightHeader
                      ? 'bg-[#F8F8F6]'
                      : 'bg-ivory'
                }`}
              />
            </span>
          </button>
        </div>
      </header>

      {/* Modern Full-Screen Animated Editorial Menu Overlay */}
      {isMenuOpen && (
        <div
          id="site-nav-menu"
          role="dialog"
          aria-modal="true"
          aria-label="Menu de navegação"
          data-testid="nav-menu-overlay"
          className="menu-overlay-in fixed inset-0 z-40 bg-canvas-dark/[0.97] text-ivory flex flex-col overflow-y-auto overscroll-contain"
        >
          {/* Quiet architectural watermark behind menu items */}
          <div
            aria-hidden="true"
            className="pointer-events-none select-none fixed inset-x-0 bottom-0 overflow-hidden flex justify-center opacity-[0.03]"
          >
            <span className="font-display font-extrabold text-[clamp(5.5rem,24vw,19rem)] leading-[0.85] tracking-[-0.05em] whitespace-nowrap">
              {BRAND_INFO.wordmark}
            </span>
          </div>

          <div className="relative z-10 max-w-[1120px] w-full mx-auto px-5 sm:px-8 md:px-12 pt-24 md:pt-28 pb-safe-footer md:pb-10 flex-1 flex flex-col justify-between gap-8 box-border">
            <div className="my-auto w-full flex flex-col gap-8">
              {/* Primary Editorial Navigation Links (single clean index — zero duplicated cards or category pills) */}
              <nav
                aria-label="Navegação completa"
                className="w-full flex flex-col border-t border-white/10"
              >
                {MENU_SECTIONS.map((item, idx) => (
                  <button
                    key={item.targetId}
                    type="button"
                    onClick={() => handleNavigate(item.targetId)}
                    style={{ animationDelay: `${60 + idx * 45}ms` }}
                    className="menu-item-rise group w-full py-4 md:py-5 border-b border-white/10 flex items-center justify-between gap-4 text-left cursor-pointer focus-ivory touch-press"
                  >
                    <span className="inline-flex items-baseline gap-4 sm:gap-6 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:translate-x-2">
                      <span className="font-editorial-serif italic text-[14px] sm:text-[15px] font-medium tabular-nums text-stone/80 group-hover:text-ivory transition-colors duration-200">
                        {item.index}
                      </span>
                      <span
                        className={`${
                          idx % 2 === 1
                            ? 'font-editorial-serif italic font-semibold tracking-[-0.015em]'
                            : 'font-display font-bold tracking-[-0.032em]'
                        } text-[1.9rem] sm:text-[2.65rem] md:text-[3.2rem] leading-[1.06] text-ivory/90 group-hover:text-white transition-colors duration-200`}
                      >
                        {item.label}
                      </span>
                    </span>

                    <ArrowUpRight className="w-5 h-5 sm:w-6 sm:h-6 text-stone/60 transition-[transform,color] duration-300 group-hover:text-ivory group-hover:translate-x-0.5 group-hover:-translate-y-0.5 shrink-0" />
                  </button>
                ))}
              </nav>

              <div
                style={{ animationDelay: '240ms' }}
                className="menu-item-rise flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1"
              >
                <span className="font-sans text-[13px] text-stone">
                  {BRAND_INFO.coverageDisplay}
                </span>

                <button
                  type="button"
                  data-testid="menu-vip-cta"
                  onClick={handleOpenVipFromMenu}
                  className="btn-primary-solid min-h-[48px] px-7 rounded-full bg-neo-magenta hover-magenta text-white font-display text-[14.5px] font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer focus-ivory"
                >
                  <span>Entrar no Grupo VIP</span>
                  <ArrowUpRight className="w-4 h-4 shrink-0" strokeWidth={2} />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
