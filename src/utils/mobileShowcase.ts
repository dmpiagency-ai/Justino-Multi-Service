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

export const MOBILE_DRAG_THRESHOLD_PX = 52;
export const MOBILE_VELOCITY_THRESHOLD_PX_MS = 0.35;
export const MOBILE_MIN_FLICK_DISTANCE_PX = 24;
export const MOBILE_SWIPE_TRANSITION_MS = 280;
export const MOBILE_DRAG_MAX_OFFSET_PX = 34;

export type MobileGestureMode = 'idle' | 'horizontal' | 'vertical';

export function classifyPointerGestureMode(
  dx: number,
  dy: number,
  currentMode: MobileGestureMode
): MobileGestureMode {
  if (currentMode !== 'idle') return currentMode;
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absY > 10 && absY >= absX * 0.9) {
    return 'vertical';
  }
  if (absX > 14 && absX > absY * 1.4) {
    return 'horizontal';
  }
  return 'idle';
}

export function computeDampedDragX(
  dx: number,
  activeIndex: number,
  totalSlides = MOBILE_HERO_SLIDES.length
): number {
  if (!Number.isFinite(dx)) return 0;
  const atLeadingEdge = activeIndex <= 0 && dx > 0;
  const atTrailingEdge = activeIndex >= totalSlides - 1 && dx < 0;
  const factor = atLeadingEdge || atTrailingEdge ? 0.14 : 0.25;
  const maxPx = atLeadingEdge || atTrailingEdge ? 20 : MOBILE_DRAG_MAX_OFFSET_PX;
  return Math.max(-maxPx, Math.min(maxPx, dx * factor));
}

export function resolveHorizontalFlickTarget(params: {
  dx: number;
  elapsedMs: number;
  activeIndex: number;
  totalSlides?: number;
}): number | null {
  const total = params.totalSlides ?? MOBILE_HERO_SLIDES.length;
  const absDx = Math.abs(params.dx);
  const dt = Math.max(1, Number.isFinite(params.elapsedMs) ? params.elapsedMs : 1);
  const vx = absDx / dt;

  const isCommitted =
    absDx >= MOBILE_DRAG_THRESHOLD_PX ||
    (vx >= MOBILE_VELOCITY_THRESHOLD_PX_MS && absDx >= MOBILE_MIN_FLICK_DISTANCE_PX);

  if (!isCommitted) return null;

  if (params.dx < 0 && params.activeIndex < total - 1) {
    return params.activeIndex + 1;
  }
  if (params.dx > 0 && params.activeIndex > 0) {
    return params.activeIndex - 1;
  }
  return null;
}

export function computeVerticalCurtainState(
  scrollY: number,
  heroHeight: number,
  reducedMotion = false
): { progress: number; yPx: number; scale: number; scrimOpacity: number } {
  const safeH = Number.isFinite(heroHeight) && heroHeight > 0 ? heroHeight : 844;
  const safeY = Number.isFinite(scrollY) ? scrollY : 0;
  const progress = Math.max(0, Math.min(1, safeY / safeH));
  if (reducedMotion) {
    return { progress, yPx: 0, scale: 1, scrimOpacity: 0 };
  }
  return {
    progress,
    yPx: progress * 54,
    scale: 1.02 + progress * 0.06,
    scrimOpacity: progress * 0.38,
  };
}

export const MOBILE_VIDEO_MOUNT_DEBOUNCE_MS = 120;
export const MOBILE_HOLD_PAUSE_DELAY_MS = 180;
export const MOBILE_TAP_MAX_MOVE_PX = 10;

export type MobilePointerState =
  | 'idle'
  | 'pressing'
  | 'holding'
  | 'horizontal_drag'
  | 'vertical_scroll';

export function getAdjacentPosterIndices(
  activeIndex: number,
  totalSlides = MOBILE_HERO_SLIDES.length
): number[] {
  if (!Number.isFinite(activeIndex) || totalSlides <= 1) return [];
  const safeIdx = clampSlideIndex(activeIndex, totalSlides);
  const neighbors: number[] = [];
  if (safeIdx - 1 >= 0) neighbors.push(safeIdx - 1);
  if (safeIdx + 1 < totalSlides) neighbors.push(safeIdx + 1);
  return neighbors;
}

export function shouldAllowVideoMount(params: {
  slideIndex: number;
  activeIndex: number;
  videoMountIndex: number;
  reducedMotion: boolean;
  isSaveDataLocked: boolean;
  hasVideoUrl: boolean;
  isFailed: boolean;
  isBlocked: boolean;
}): boolean {
  return (
    params.slideIndex === params.activeIndex &&
    params.slideIndex === params.videoMountIndex &&
    !params.reducedMotion &&
    !params.isSaveDataLocked &&
    params.hasVideoUrl &&
    !params.isFailed &&
    !params.isBlocked
  );
}

export function resolvePointerReleaseAction(params: {
  pointerState: MobilePointerState;
  dx: number;
  dy: number;
  elapsedMs: number;
  didHoldPause: boolean;
}): 'flick_check' | 'resume_from_hold' | 'tap' | 'cancel' {
  if (params.pointerState === 'horizontal_drag') return 'flick_check';
  if (params.pointerState === 'vertical_scroll' || params.pointerState === 'idle') return 'cancel';
  if (params.pointerState === 'holding' || params.didHoldPause) return 'resume_from_hold';
  const moved = Math.hypot(params.dx, params.dy);
  if (params.elapsedMs > MOBILE_HOLD_PAUSE_DELAY_MS && moved < MOBILE_TAP_MAX_MOVE_PX) {
    return 'resume_from_hold';
  }
  if (moved < MOBILE_TAP_MAX_MOVE_PX && params.elapsedMs <= MOBILE_HOLD_PAUSE_DELAY_MS) {
    return 'tap';
  }
  return 'cancel';
}


