import { MEDIA_CHAPTERS, type MediaChapterId } from '../data/chapters';

export interface MobileHeroSlideConfig {
  chapterIndex: number;
  id: MediaChapterId;
  index: string;
  shortLabel: string;
  imagePath: string;
  imageAlt: string;
  objectPositionClass: string;
  taglineBefore: string;
  taglineHighlight: string;
  taglineAfter: string;
  isCompactBody?: boolean;
  needsStrongTopScrim?: boolean;
  /** Vertical upward lift (%) matching ContinuousShowcase MOBILE_PORTRAIT_FRAMING so copy clears bottom subjects */
  liftPct: number;
}

export const MOBILE_AUTO_ADVANCE_MS = 5500;

/**
 * Curated sharpest representative WebP frame per chapter (total ~123 KB across all 5 slides).
 * Uses `poster.webp` where razor-sharp and upgrades `03 Gaming`, `04 TVs & Portáteis`, and
 * `05 Casas` to their brightest, sharpest illuminated studio frames from `public/frames/`.
 */
export const MOBILE_HERO_SLIDES: readonly MobileHeroSlideConfig[] = [
  {
    chapterIndex: 0,
    id: 'smartphones',
    index: '01',
    shortLabel: 'Smartphones',
    imagePath: '/frames/smartphones/frame_060.webp',
    imageAlt: 'Smartphone topo de gama na mão com ecrã aceso sobre caixa de estúdio',
    objectPositionClass: 'object-[50%_46%]',
    taglineBefore: 'Potência e acabamento elegante ',
    taglineHighlight: 'a bom preço',
    taglineAfter: ' na sua mão.',
    liftPct: -10.5,
  },
  {
    chapterIndex: 1,
    id: 'viaturas',
    index: '02',
    shortLabel: 'Viaturas',
    imagePath: '/frames/viaturas/poster.webp',
    imageAlt: 'Viatura branca impecável em estúdio escuro',
    objectPositionClass: 'object-[53%_50%]',
    taglineBefore: 'Seguro, motor impecável, AC a gelar e ',
    taglineHighlight: 'documentação em dia',
    taglineAfter: '.',
    needsStrongTopScrim: true,
    liftPct: -4.5,
  },
  {
    chapterIndex: 2,
    id: 'gaming',
    index: '03',
    shortLabel: 'Gaming',
    imagePath: '/frames/gaming/frame_055.webp',
    imageAlt: 'Consola PlayStation 5, comando DualSense e jogo físico em estúdio',
    objectPositionClass: 'object-[50%_44%]',
    taglineBefore: 'Mais diversão e entretenimento ',
    taglineHighlight: 'em alta resolução',
    taglineAfter: '.',
    liftPct: -6.5,
  },
  {
    chapterIndex: 3,
    id: 'casa-tech',
    index: '04',
    shortLabel: 'TVs & PC',
    imagePath: '/frames/casa-tech/frame_034.webp',
    imageAlt: 'Smart TV ligada com sistema de som e portátil aberto em estúdio',
    objectPositionClass: 'object-[50%_50%]',
    taglineBefore: 'Fluidez para trabalhar e ',
    taglineHighlight: 'ecrã de cinema',
    taglineAfter: ' para relaxar.',
    liftPct: -15.5,
  },
  {
    chapterIndex: 4,
    id: 'imoveis',
    index: '05',
    shortLabel: 'Casas',
    imagePath: '/frames/imoveis/frame_060.webp',
    imageAlt: 'Moradia moderna iluminada com fachada LED e quintal pavimentado',
    objectPositionClass: 'object-[50%_40%]',
    taglineBefore:
      'Moradias Tipo 2 e Tipo 3 prontas a habitar, com quintal e fácil acesso. Conquiste a sua casa própria ',
    taglineHighlight: 'sem gastar demais',
    taglineAfter: '.',
    isCompactBody: true,
    liftPct: -9.5,
  },
] as const;

export function clampSlideIndex(index: number, total = MOBILE_HERO_SLIDES.length): number {
  if (!Number.isFinite(index) || total <= 0) return 0;
  return Math.max(0, Math.min(total - 1, Math.round(index)));
}

export function computeSlideIndexFromScroll(
  scrollLeft: number,
  slideWidth: number,
  total = MOBILE_HERO_SLIDES.length
): number {
  if (!Number.isFinite(scrollLeft) || !Number.isFinite(slideWidth) || slideWidth <= 0 || total <= 0) {
    return 0;
  }
  return clampSlideIndex(Math.round(scrollLeft / slideWidth), total);
}

export function computeNextAutoAdvanceIndex(
  currentIndex: number,
  total = MOBILE_HERO_SLIDES.length
): number {
  if (total <= 1) return 0;
  const safe = clampSlideIndex(currentIndex, total);
  return (safe + 1) % total;
}

export function shouldAutoAdvance(params: {
  isHeroInView: boolean;
  hasUserInteracted: boolean;
  prefersReducedMotion: boolean;
}): boolean {
  return params.isHeroInView && !params.hasUserInteracted && !params.prefersReducedMotion;
}

export function resolveChapterIndexById(chapterId: string): number {
  return MEDIA_CHAPTERS.findIndex((chapter) => chapter.id === chapterId);
}

export interface SlideVideoLoadState {
  shouldAttachSrc: boolean;
  preload: 'auto' | 'metadata' | 'none';
}

/**
 * Mobile data-saving video window:
 * - Active slide (`i === activeIndex`): attach `src` with `preload="auto"`
 * - Immediate neighbors (`|i - activeIndex| === 1`): attach `src` with `preload="metadata"`
 * - Distant slides (`|i - activeIndex| > 1`) or when video disabled (`saveData` / reduced motion):
 *   omit `src` and set `preload="none"`.
 */
export function resolveSlideVideoLoadState(
  slideIndex: number,
  activeIndex: number,
  options: { allowVideo: boolean }
): SlideVideoLoadState {
  if (!options.allowVideo) {
    return { shouldAttachSrc: false, preload: 'none' };
  }
  const distance = Math.abs(slideIndex - activeIndex);
  if (distance === 0) {
    return { shouldAttachSrc: true, preload: 'auto' };
  }
  if (distance === 1) {
    return { shouldAttachSrc: true, preload: 'metadata' };
  }
  return { shouldAttachSrc: false, preload: 'none' };
}

/**
 * Enforces strict single-video playback on mobile: only the active slide plays,
 * and only while the hero is visible, the tab is foregrounded, reduced motion is off,
 * and Data Saver (`saveData`) is off.
 */
export function shouldPlaySlideVideo(params: {
  slideIndex: number;
  activeIndex: number;
  isHeroInView: boolean;
  isTabHidden: boolean;
  prefersReducedMotion: boolean;
  saveData: boolean;
}): boolean {
  return (
    params.slideIndex === params.activeIndex &&
    params.isHeroInView &&
    !params.isTabHidden &&
    !params.prefersReducedMotion &&
    !params.saveData
  );
}

export function readConnectionSaveData(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (
    navigator as Navigator & {
      connection?: { saveData?: boolean };
    }
  ).connection;
  return Boolean(conn?.saveData);
}

/** Pause on final frame before auto-advancing (prior to any manual user interaction). */
export const MOBILE_END_HOLD_MS = 700;

/**
 * Fallback duration (seconds) when `video.duration` is unavailable or non-finite:
 * 4s for chapters 01–04, 5s for chapter 05 (Casas).
 */
export function getFallbackDurationSec(slideIndex: number): number {
  return slideIndex === 4 ? 5 : 4;
}

export function resolveVideoDurationSec(rawDuration: number, slideIndex: number): number {
  if (Number.isFinite(rawDuration) && rawDuration > 0.25) {
    return rawDuration;
  }
  return getFallbackDurationSec(slideIndex);
}

export function computeVideoProgress(currentTimeSec: number, durationSec: number): number {
  if (!Number.isFinite(currentTimeSec) || !Number.isFinite(durationSec) || durationSec <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(1, currentTimeSec / durationSec));
}

export function shouldTriggerOneShotAutoAdvance(params: {
  hasUserInteracted: boolean;
  activeIndex: number;
  totalSlides?: number;
  isHeroInView: boolean;
  isTabHidden: boolean;
  prefersReducedMotion: boolean;
}): boolean {
  const total = params.totalSlides ?? MOBILE_HERO_SLIDES.length;
  return (
    !params.hasUserInteracted &&
    params.activeIndex >= 0 &&
    params.activeIndex < total - 1 &&
    params.isHeroInView &&
    !params.isTabHidden &&
    !params.prefersReducedMotion
  );
}

export interface SwipeParallaxState {
  distance: number;
  mediaTranslatePct: number;
  mediaScale: number;
  copyTranslatePx: number;
  copyOpacity: number;
}

/**
 * Computes zero-black-edge 2.5D parallax transforms for a slide at normalized distance `d`
 * (`-1` to `1`) from the viewport center.
 * Because `translate3d(tx%, 0, 0)` shifts each edge by `|tx%|`, the minimum scale guaranteeing
 * zero exposed edge is `1 + 2 * |tx%| = 1 + 0.28 * |d|`; we add a small overscan margin (`0.30 * |d| + 0.006`)
 * while keeping exact `scale(1)` at rest (`|d| <= 0.001`).
 */
export function computeSwipeParallax(rawDistance: number): SwipeParallaxState {
  const d = Number.isFinite(rawDistance) ? Math.max(-1, Math.min(1, rawDistance)) : 0;
  const absD = Math.abs(d);
  const mediaTranslatePct = absD <= 0.001 ? 0 : d * -14;
  const mediaScale = absD <= 0.001 ? 1 : 1 + Math.max(absD * 0.04, absD * 0.3 + 0.006);
  const copyTranslatePx = absD <= 0.001 ? 0 : d * 18;
  const copyOpacity = Math.max(0.25, 1 - absD * 0.9);
  return {
    distance: d,
    mediaTranslatePct,
    mediaScale,
    copyTranslatePx,
    copyOpacity,
  };
}
