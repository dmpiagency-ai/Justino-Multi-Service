import { BRAND_INFO, TOTAL_CHAPTERS } from '../data/chapters';

export interface CoverDrawRect {
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

/**
 * Exact mathematical `object-fit: cover` draw coordinates preserving aspect ratio.
 */
export function computeCoverDrawRect(
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number,
  zoom = 1,
  panX = 0,
  panY = 0
): CoverDrawRect {
  if (srcWidth <= 0 || srcHeight <= 0 || dstWidth <= 0 || dstHeight <= 0) {
    return { dx: 0, dy: 0, dw: dstWidth, dh: dstHeight };
  }

  const srcRatio = srcWidth / srcHeight;
  const dstRatio = dstWidth / dstHeight;

  let baseW: number;
  let baseH: number;

  if (dstRatio > srcRatio) {
    baseW = dstWidth;
    baseH = dstWidth / srcRatio;
  } else {
    baseH = dstHeight;
    baseW = dstHeight * srcRatio;
  }

  const safeZoom = Math.max(1, zoom);
  const dw = baseW * safeZoom;
  const dh = baseH * safeZoom;

  const maxOffsetX = Math.max(0, (dw - dstWidth) * 0.5);
  const maxOffsetY = Math.max(0, (dh - dstHeight) * 0.5);

  const clampedPanX = Math.max(-1, Math.min(1, panX));
  const clampedPanY = Math.max(-1, Math.min(1, panY));

  const dx = (dstWidth - dw) * 0.5 - clampedPanX * maxOffsetX;
  const dy = (dstHeight - dh) * 0.5 - clampedPanY * maxOffsetY;

  return { dx, dy, dw, dh };
}

export interface MobilePortraitFramingOptions {
  /** Extra optical scale from match-cut transitions or subtle breathing zoom (default 1) */
  scale?: number;
  /** Vertical placement factor in available free height [0..1] (default 0.36) */
  verticalBias?: number;
  /** Upward viewport lift ratio (negative moves up so subject clears bottom HUD) */
  liftRatio?: number;
  /** Additional pixel offsets from match-cut camera motion or parallax */
  offsetX?: number;
  offsetY?: number;
}

/**
 * Computes mobile/tablet portrait video framing that stays contained inside the viewport width
 * on tall phone screens (preventing horizontal cropping/"vazando") and within viewport height
 * on wider portrait tablets.
 */
export function computeMobilePortraitDrawRect(
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number,
  options: MobilePortraitFramingOptions = {}
): CoverDrawRect {
  if (srcWidth <= 0 || srcHeight <= 0 || dstWidth <= 0 || dstHeight <= 0) {
    return { dx: 0, dy: 0, dw: dstWidth, dh: dstHeight };
  }

  const {
    scale = 1,
    verticalBias = 0.36,
    liftRatio = 0,
    offsetX = 0,
    offsetY = 0,
  } = options;

  const fitScale = Math.min(dstWidth / srcWidth, dstHeight / srcHeight);
  const safeScale = Math.max(0.75, scale);
  const dw = srcWidth * fitScale * safeScale;
  const dh = srcHeight * fitScale * safeScale;

  const dx = (dstWidth - dw) * 0.5 + offsetX;
  const dy = Math.round((dstHeight - dh) * verticalBias + dstHeight * liftRatio + offsetY);

  return { dx, dy, dw, dh };
}

/**
 * Clamps normalized scroll progress into [0, 1].
 */
export function clampProgress(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * Smooth lerp step for 60fps requestAnimationFrame scrubbing with physical inertia.
 */
export function lerpProgress(
  current: number,
  target: number,
  factor = 0.12,
  epsilon = 0.0004
): number {
  const diff = target - current;
  if (Math.abs(diff) <= epsilon) {
    return target;
  }
  return current + diff * factor;
}

/**
 * Maps normalized progress [0..1] to 0-based frame index.
 */
export function progressToFrameIndex(progress: number, frameCount: number): number {
  if (frameCount <= 1) return 0;
  return Math.round(clampProgress(progress) * (frameCount - 1));
}

/**
 * Maps normalized progress [0..1] to safe HTMLVideoElement currentTime.
 */
export function progressToVideoTime(progress: number, duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  const maxSafe = Math.max(0, duration - 0.04);
  return clampProgress(progress) * maxSafe;
}

/**
 * Formats 1-indexed padded WebP frame URL (`frame_001.webp`).
 */
export function formatFrameUrl(basePath: string, zeroBasedIndex: number): string {
  const num = String(Math.max(1, zeroBasedIndex + 1)).padStart(3, '0');
  const trimmed = basePath.replace(/\/+$/, '');
  return `${trimmed}/frame_${num}.webp`;
}

/**
 * Formats chapter counter label (`01 / 06` .. `06 / 06`).
 */
export function formatChapterIndex(zeroBasedIndex: number, total = TOTAL_CHAPTERS): string {
  const clamped = Math.max(0, Math.min(total - 1, zeroBasedIndex));
  return String(clamped + 1).padStart(2, '0');
}

/**
 * Resolves the configurable VIP Group conversion URL.
 * Supports `VITE_VIP_GROUP_URL` and `NEXT_PUBLIC_VIP_GROUP_URL`, falling back to official WhatsApp.
 */
export function resolveVipGroupUrl(env?: {
  VITE_VIP_GROUP_URL?: string;
  NEXT_PUBLIC_VIP_GROUP_URL?: string;
}): string {
  const candidate = (env?.VITE_VIP_GROUP_URL ?? env?.NEXT_PUBLIC_VIP_GROUP_URL ?? '').trim();
  if (candidate && /^https?:\/\//i.test(candidate)) {
    return candidate;
  }
  return BRAND_INFO.defaultVipFallbackUrl;
}

/**
 * Builds a pre-filled WhatsApp inquiry link tailored to the chapter the buyer is exploring.
 */
export function buildCategoryInquiryUrl(chapterTitle: string): string {
  const normalized = chapterTitle.trim().toLowerCase();
  let message = `Olá Justino, quero ver as opções disponíveis em ${chapterTitle} e os preços de hoje.`;

  if (normalized.includes('smartphone')) {
    message = 'Olá Justino, quero confirmar os smartphones disponíveis agora e acompanhar no Grupo VIP.';
  } else if (normalized.includes('viatura')) {
    message = 'Olá Justino, quero pedir fotos e preços das viaturas disponíveis agora.';
  } else if (normalized.includes('gaming')) {
    message = 'Olá Justino, quero confirmar consolas, comandos e jogos disponíveis hoje.';
  } else if (normalized.includes('tv') || normalized.includes('portáte') || normalized.includes('portate')) {
    message = 'Olá Justino, quero pedir os preços atuais para Smart TVs, som, portáteis e eletrodomésticos.';
  } else if (normalized.includes('casa')) {
    message = 'Olá Justino, quero ver as casas para venda ou aluguer em Maputo e Matola e marcar visita.';
  }

  return `https://wa.me/${BRAND_INFO.whatsappDigits}?text=${encodeURIComponent(message)}`;
}

export type ChapterCtaTarget = 'group' | 'whatsapp';

const GROUP_CTA_CHAPTER_IDS = new Set<string>(['smartphones', 'gaming', 'casa-tech']);

/**
 * Determines whether a hero chapter CTA routes directly to the VIP Group
 * (`smartphones`, `gaming`, `casa-tech`) or to a dedicated WhatsApp inquiry (`viaturas`, `imoveis`).
 */
export function getChapterCtaTarget(chapterId: string): ChapterCtaTarget {
  return GROUP_CTA_CHAPTER_IDS.has(chapterId) ? 'group' : 'whatsapp';
}

/**
 * Resolves the destination URL for a hero chapter CTA.
 */
export function resolveChapterCtaUrl(
  chapter: { id: string; title: string; ctaTarget?: ChapterCtaTarget },
  vipGroupUrl?: string
): string {
  const target = chapter.ctaTarget ?? getChapterCtaTarget(chapter.id);
  if (target === 'group') {
    const candidate = (vipGroupUrl ?? '').trim();
    return candidate && /^https?:\/\//i.test(candidate)
      ? candidate
      : BRAND_INFO.defaultVipFallbackUrl;
  }
  return buildCategoryInquiryUrl(chapter.title);
}

export interface CustomRequestInput {
  category: string;
  details: string;
  location: string;
}

export interface CustomRequestValidationResult {
  valid: boolean;
  error?: string;
}

/**
 * Validates the custom request concierge form before opening WhatsApp.
 */
export function validateCustomRequest(input: CustomRequestInput): CustomRequestValidationResult {
  const details = input.details.trim();
  const category = input.category.trim();

  if (!category) {
    return { valid: false, error: 'Selecione uma categoria para continuar.' };
  }
  if (details.length < 6) {
    return {
      valid: false,
      error: 'Descreva brevemente o que procura (mínimo de 6 caracteres).',
    };
  }
  return { valid: true };
}

/**
 * Builds a structured, ready-to-send WhatsApp message from the validated custom request form.
 */
export function buildCustomRequestWhatsAppUrl(input: CustomRequestInput): string {
  const category = input.category.trim();
  const details = input.details.trim();
  const location = input.location.trim();

  const lines = [
    'Olá Justino Multi-Service! Gostaria de fazer um pedido:',
    `Categoria: ${category}`,
    `O que procuro: ${details}`,
  ];
  if (location) {
    lines.push(`Localização / preferência: ${location}`);
  }
  lines.push('Pode confirmar a disponibilidade e o valor?');

  return `https://wa.me/${BRAND_INFO.whatsappDigits}?text=${encodeURIComponent(lines.join('\n'))}`;
}

export type TransitionKind =
  | 'orbital-lens-blend'
  | 'velocity-light-sweep'
  | 'dolly-pullback-match'
  | 'architectural-tilt-rise';

export interface ChapterTransitionState {
  fromIndex: number;
  toIndex: number;
  kind: TransitionKind;
  /** Eased 0..1 cinematic match-cut progress across the chapter boundary */
  progress: number;
  /** Smooth 0..1..0 optical energy peak at exact match-cut midpoint (0.5) */
  midpointPeak: number;
  /** Energy-preserving opacity for the outgoing scene (1 -> 0) */
  outAlpha: number;
  /** Energy-preserving opacity for the incoming scene (0 -> 1) */
  inAlpha: number;
}

export interface ChapterBlendState {
  index: number;
  localProgress: number;
  mediaOpacity: number;
  copyOpacity: number;
  copyShiftX: number;
  copyShiftY: number;
  copyScale: number;
  depthScale: number;
  /** Staggered choreography curves (0..1) for luxury editorial kinetic reveals */
  badgeOpacity: number;
  badgeShiftY: number;
  titleReveal: number;
  subtitleOpacity: number;
  ctaOpacity: number;
  ctaScale: number;
  /** Separate entrance (0->1) and exit (1->0) copy curves for asymmetric motion coupling */
  enterCopy: number;
  exitCopy: number;
}

export interface ContinuousStoryFrame {
  activeIndex: number;
  chapters: ChapterBlendState[];
  /** Non-null during the deep optical match-cut bridge between adjacent chapters */
  activeTransition: ChapterTransitionState | null;
}

const BOUNDARY_TRANSITIONS: TransitionKind[] = [
  'orbital-lens-blend',      // 01 Smartphones -> 02 Viaturas: dynamic orbital twist & portal zoom blend
  'velocity-light-sweep',    // 02 Viaturas    -> 03 Gaming:   automotive headlight sweep & speed glide
  'dolly-pullback-match',    // 03 Gaming          -> 04 TVs & Portáteis: continuous camera dolly-out match (KEPT)
  'architectural-tilt-rise', // 04 TVs & Portáteis -> 05 Casas:           vertical crane tilt-up reveal (KEPT)
];

export function getTransitionKindForBoundary(fromIndex: number): TransitionKind {
  return BOUNDARY_TRANSITIONS[fromIndex % BOUNDARY_TRANSITIONS.length] ?? 'architectural-tilt-rise';
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function easeInOutSine(t: number): number {
  const x = clampProgress(t);
  return -(Math.cos(Math.PI * x) - 1) / 2;
}

/**
 * Computes the normalized scroll position (0..1) inside the continuous showcase track
 * where a given chapter is cleanly settled and fully visible.
 */
export function getChapterAnchorProgress(chapterIndex: number, chapterCount: number): number {
  if (chapterCount <= 1) return 0;
  const clamped = Math.max(0, Math.min(chapterCount - 1, chapterIndex));
  if (clamped === 0) return 0;
  const seg = 1 / chapterCount;
  const blend = seg * 0.26;
  return clampProgress(clamped * seg + blend * 1.18);
}

export interface ResponsiveScrollOptions {
  /** Frame delta in seconds (normalized so 60Hz and 120Hz screens feel identical) */
  dtSec: number;
  /** Exponential catch-up rate (higher = tighter 1:1 glued feel to finger/wheel) */
  responsiveness?: number;
  /** Honors prefers-reduced-motion */
  reducedMotion?: boolean;
  /** Convergence threshold */
  epsilon?: number;
}

/**
 * Crisp, frame-rate-independent 60fps/120fps scroll damper with zero artificial speed cap.
 * Tracks thumb and wheel motion immediately in both directions so every product video
 * feels locked to the user's scroll gesture with silky physical responsiveness.
 */
export function stepResponsiveScrollProgress(
  current: number,
  target: number,
  options: ResponsiveScrollOptions
): number {
  const safeCurrent = clampProgress(current);
  const safeTarget = clampProgress(target);
  const epsilon = options.epsilon ?? 0.0001;

  if (options.reducedMotion) {
    return safeTarget;
  }

  const diff = safeTarget - safeCurrent;
  if (Math.abs(diff) <= epsilon) {
    return safeTarget;
  }

  const dt = Math.max(0.002, Math.min(0.05, Number.isFinite(options.dtSec) ? options.dtSec : 1 / 60));
  const responsiveness = options.responsiveness ?? 16.5;
  const alpha = 1 - Math.exp(-responsiveness * dt);
  return clampProgress(safeCurrent + diff * alpha);
}

export interface SubFrameBlendIndices {
  i0: number;
  i1: number;
  blend: number;
}

/**
 * Pure sub-frame crossfade computation between adjacent sequence frames `i0` and `i1`.
 * Enables smooth 120Hz micro-blending only in the active crossfade window (0.04 < blend < 0.96)
 * and snaps cleanly to a single sharp frame outside that band.
 */
export function computeSubFrameBlend(
  localProgress: number,
  frameCount: number
): SubFrameBlendIndices {
  if (frameCount <= 1) {
    return { i0: 0, i1: 0, blend: 0 };
  }
  const exact = clampProgress(localProgress) * (frameCount - 1);
  const i0 = Math.floor(exact);
  const i1 = Math.min(i0 + 1, frameCount - 1);
  const frac = exact - i0;
  if (i1 === i0 || frac <= 0.04) {
    return { i0, i1: i0, blend: 0 };
  }
  if (frac >= 0.96) {
    return { i0: i1, i1, blend: 0 };
  }
  return { i0, i1, blend: frac };
}

export interface DirectShowcaseProgress {
  storyProgress: number;
  curtainProgress: number;
}

/**
 * Maps live native `window.scrollY` directly against cached showcase track geometry
 * into exact `[0..1]` story and exit-curtain progress with zero extra rAF latency or layout reads.
 */
export function computeDirectShowcaseProgress(
  scrollY: number,
  trackTop: number,
  storyDistance: number,
  curtainDistance: number,
  viewportHeight?: number
): DirectShowcaseProgress {
  const safeScrollY = Number.isFinite(scrollY) ? scrollY : 0;
  const safeTop = Number.isFinite(trackTop) ? trackTop : 0;
  const safeStory = Math.max(1, Number.isFinite(storyDistance) ? storyDistance : 1);
  const safeCurtain = Math.max(1, Number.isFinite(curtainDistance) ? curtainDistance : 1);
  // When mobile URL bar collapses, window.innerHeight can exceed 100svh (curtainDistance).
  // Use the real editorial top (trackTop + storyDistance + curtainDistance) against live viewportHeight
  // so curtainProgress begins strictly as the white sheet enters the visible bottom edge.
  const liveVh =
    typeof viewportHeight === 'number' && Number.isFinite(viewportHeight) && viewportHeight > 0
      ? viewportHeight
      : safeCurtain;
  const editorialTop = safeTop + safeStory + safeCurtain;
  const curtainStartY = Math.max(safeTop + 1, editorialTop - liveVh);
  const effectiveStory = Math.max(1, curtainStartY - safeTop);
  const effectiveCurtain = Math.max(1, editorialTop - curtainStartY);

  const relY = safeScrollY - safeTop;
  if (relY <= 0) {
    return { storyProgress: 0, curtainProgress: 0 };
  }
  if (relY < effectiveStory) {
    return {
      storyProgress: clampProgress(relY / effectiveStory),
      curtainProgress: 0,
    };
  }
  return {
    storyProgress: 1,
    curtainProgress: clampProgress((relY - effectiveStory) / effectiveCurtain),
  };
}

/**
 * Resolves the reported active chapter index with a symmetric deadband (`±halfBand`)
 * around each chapter boundary (`0.20, 0.40, 0.60, 0.80`) so slow finger micro-tremors
 * (`±0.5px–1px`) hovering on a seam never strobe `activeIndex`, ambient glow, or frame preloading.
 */
export function resolveHysteresisChapterIndex(
  globalProgress: number,
  currentIndex: number,
  chapterCount: number,
  halfBand = 0.008
): number {
  const count = Math.max(1, Math.floor(chapterCount));
  const p = clampProgress(globalProgress);
  const rawIdx = Math.min(count - 1, Math.floor(p * count));
  const safeCurrent = Math.max(0, Math.min(count - 1, Math.floor(currentIndex)));
  if (rawIdx === safeCurrent) return safeCurrent;

  const seg = 1 / count;
  const band = Math.max(0, Math.min(seg * 0.2, halfBand));
  const lower = safeCurrent * seg - band;
  const upper = (safeCurrent + 1) * seg + band;

  if (p > lower && p < upper) {
    return safeCurrent;
  }
  return rawIdx;
}


/**
 * Maps a single continuous global scroll progress [0..1] across N chapters into
 * deep optical match-cut transitions where outgoing animations stay in motion while
 * seamlessly handing momentum directly into the incoming scene's entrance.
 */
export function computeContinuousStoryFrame(
  globalProgress: number,
  chapterCount: number
): ContinuousStoryFrame {
  const count = Math.max(1, chapterCount);
  const p = clampProgress(globalProgress);
  const seg = 1 / count;
  // Deep, breathing cinema bridge window so scenes link fluidly with zero abrupt cuts
  const blend = seg * 0.26;

  const activeIndex = Math.min(count - 1, Math.floor(p * count));
  const chapters: ChapterBlendState[] = [];

  // Detect deep optical match-cut bridge centered across each chapter boundary.
  // Boundaries 1..3 (Viaturas -> Gaming -> TVs -> Casas) stay compact so those 3 heroes
  // finish their visual animation cleanly and hold a crisp beat before transitioning out.
  let activeTransition: ChapterTransitionState | null = null;
  const getBoundaryHalfWidth = (boundaryIdx: number) =>
    boundaryIdx >= 1 ? seg * 0.14 : seg * 0.24;

  for (let b = 0; b < count - 1; b++) {
    const boundary = (b + 1) * seg;
    const half = getBoundaryHalfWidth(b);
    if (p > boundary - half && p < boundary + half) {
      const raw = (p - (boundary - half)) / (half * 2);
      const eased = easeInOutSine(raw);
      const midpointPeak = Math.sin(eased * Math.PI);
      // For b >= 1 (Viaturas, Gaming, TVs exits), keep outgoing visual slightly fuller until midpoint
      // so the hero feels properly finished before handing off to the next scene.
      const outRaw = clampProgress(b >= 1 ? 1 - Math.max(0, (eased - 0.12) / 0.88) * 1.12 : 1 - eased * 1.18);
      const inRaw = clampProgress((eased - 0.16) / 0.84);
      const outAlpha = clampProgress(Math.pow(outRaw, b >= 1 ? 1.32 : 1.45));
      const inAlpha = clampProgress(Math.pow(inRaw, 1.45));
      activeTransition = {
        fromIndex: b,
        toIndex: b + 1,
        kind: getTransitionKindForBoundary(b),
        progress: eased,
        midpointPeak,
        outAlpha,
        inAlpha,
      };
      break;
    }
  }

  for (let i = 0; i < count; i++) {
    const start = i * seg;
    const end = (i + 1) * seg;

    // Continuous motion overlap ("L-cut" action match):
    // Chapters 1..3 (Viaturas, Gaming, TVs & Portáteis) complete ~94% of their frame sequence
    // before the exit transition begins so the final visual pose always lands cleanly.
    const motionOverlap = seg * 0.1;
    const animStart = i === 0 ? 0 : Math.max(0, start - motionOverlap);
    const animEnd = i === count - 1 ? 1 : Math.min(1, end + motionOverlap);
    const linearLocal = clampProgress((p - animStart) / Math.max(0.0001, animEnd - animStart));
    const localProgress =
      i >= 1 && i <= 3
        ? clampProgress(1 - Math.pow(1 - linearLocal, 1.72))
        : linearLocal;

    const enterHalf = i > 0 ? getBoundaryHalfWidth(i - 1) : seg * 0.24;
    const exitHalf = i < count - 1 ? getBoundaryHalfWidth(i) : seg * 0.24;

    // Smooth optical presence curves (used for reduced-motion fallback & visibility culling)
    const enterMedia = i === 0 ? 1 : smoothstep(start - enterHalf, start + enterHalf * 0.9, p);
    const exitMedia =
      i === count - 1 ? 1 : 1 - smoothstep(end - exitHalf * 0.9, end + exitHalf, p);
    const mediaOpacity = clampProgress(Math.min(enterMedia, exitMedia));

    // Delayed typography exit for Viaturas, Gaming, and TVs & Portáteis (1..3) so text & CTA
    // stay settled alongside the finished hero frame until ~90.5% of the segment.
    const copyExitStart = i >= 1 && i <= 3 ? end - seg * 0.095 : end - seg * 0.125;
    const badgeExitStart = i >= 1 && i <= 3 ? end - seg * 0.095 : end - seg * 0.125;
    const titleExitStart = i >= 1 && i <= 3 ? end - seg * 0.088 : end - seg * 0.105;
    const subExitStart = i >= 1 && i <= 3 ? end - seg * 0.092 : end - seg * 0.12;
    const ctaExitStart = i >= 1 && i <= 3 ? end - seg * 0.088 : end - seg * 0.112;

    const enterCopy = i === 0 ? 1 : smoothstep(start + seg * 0.012, start + seg * 0.145, p);
    const exitCopy =
      i === count - 1 ? 1 : 1 - smoothstep(copyExitStart, end - seg * 0.01, p);
    const copyOpacity = clampProgress(Math.min(enterCopy, exitCopy));

    // Staggered editorial choreography tightly hugging the optical transition bridge
    const enterBadge = i === 0 ? 1 : smoothstep(start + seg * 0.008, start + seg * 0.115, p);
    const exitBadge =
      i === count - 1 ? 1 : 1 - smoothstep(badgeExitStart, end - seg * 0.018, p);
    const badgeOpacity = clampProgress(Math.min(enterBadge, exitBadge));
    const badgeShiftY = (1 - enterBadge) * 10 - (1 - exitBadge) * 8;

    const enterTitle = i === 0 ? 1 : smoothstep(start + seg * 0.014, start + seg * 0.132, p);
    const exitTitle =
      i === count - 1 ? 1 : 1 - smoothstep(titleExitStart, end - seg * 0.01, p);
    const titleReveal = clampProgress(Math.min(enterTitle, exitTitle));

    const enterSub = i === 0 ? 1 : smoothstep(start + seg * 0.024, start + seg * 0.148, p);
    const exitSub =
      i === count - 1 ? 1 : 1 - smoothstep(subExitStart, end - seg * 0.016, p);
    const subtitleOpacity = clampProgress(Math.min(enterSub, exitSub));

    const enterCta = i === 0 ? 1 : smoothstep(start + seg * 0.036, start + seg * 0.162, p);
    const exitCta =
      i === count - 1 ? 1 : 1 - smoothstep(ctaExitStart, end - seg * 0.012, p);
    const ctaOpacity = clampProgress(Math.min(enterCta, exitCta));
    const ctaScale = 0.96 + ctaOpacity * 0.04;

    // Couple typography entrance & exit vectors directly to each boundary's optical match-cut!
    const enterKind = i > 0 ? getTransitionKindForBoundary(i - 1) : null;
    const exitKind = i < count - 1 ? getTransitionKindForBoundary(i) : null;

    let copyShiftX = 0;
    let copyShiftY = 0;
    let copyScale = 1;

    const inMissing = 1 - enterCopy;
    if (inMissing > 0 && enterKind) {
      if (enterKind === 'orbital-lens-blend') {
        copyScale -= inMissing * 0.06;
        copyShiftX -= inMissing * 18;
        copyShiftY += inMissing * 14;
      } else if (enterKind === 'velocity-light-sweep') {
        copyShiftX += inMissing * 34;
        copyScale += inMissing * 0.03;
      } else if (enterKind === 'dolly-pullback-match') {
        copyScale += inMissing * 0.045;
        copyShiftY += inMissing * 8;
      } else {
        // architectural-tilt-rise: camera tilts up so scene enters gently downward
        copyShiftY -= inMissing * 20;
      }
    }

    const outMissing = 1 - exitCopy;
    if (outMissing > 0 && exitKind) {
      if (exitKind === 'orbital-lens-blend') {
        copyScale += outMissing * 0.065;
        copyShiftX += outMissing * 16;
        copyShiftY -= outMissing * 12;
      } else if (exitKind === 'velocity-light-sweep') {
        copyShiftX -= outMissing * 34;
        copyScale -= outMissing * 0.025;
      } else if (exitKind === 'dolly-pullback-match') {
        copyScale -= outMissing * 0.045;
        copyShiftY -= outMissing * 10;
      } else {
        // architectural-tilt-rise: outgoing glides downward as camera tilts up
        copyShiftY += outMissing * 20;
      }
    }

    // Gentle living cinema lens breathing across settled chapter playback
    const depthScale = 1 + (1 - enterMedia) * 0.04 - (1 - exitMedia) * 0.02;

    chapters.push({
      index: i,
      localProgress,
      mediaOpacity,
      copyOpacity,
      copyShiftX,
      copyShiftY,
      copyScale,
      depthScale,
      badgeOpacity,
      badgeShiftY,
      titleReveal,
      subtitleOpacity,
      ctaOpacity,
      ctaScale,
      enterCopy,
      exitCopy,
    });
  }

  return { activeIndex, chapters, activeTransition };
}

export interface ChapterTextKinematics {
  containerTransform: string;
  titleTransform: string;
  titleClipPath: string;
  titleOrigin: string;
  subTransform: string;
  ctaTransform: string;
  badgeTransform: string;
  /** Exposed scalar angles/shifts for crisp inspection & unit testing */
  rotateDeg: number;
  skewXDeg: number;
  clipBottomPct: number;
}

/**
 * Computes chapter-specific, pure-compositor typography kinematics directly coupled to
 * each scene's optical match-cut transition:
 * - 01 Smartphones: orbital tilt settle & clockwise vortex twist on exit
 * - 02 Viaturas: automotive forward skewX whip & high-velocity horizontal glide
 * - 03 Gaming: energetic scale-snap entrance & dolly depth retreat
 * - 04 TVs & Portáteis: macro dolly-out zoom settle & downward crane release
 * - 05 Casas: grounded architectural floor-to-sky rise with baseline clip-path unmask
 */
export function computeChapterTextKinematics(
  chapterIndex: number,
  ch: ChapterBlendState,
  options: { reducedMotion?: boolean; isMobile?: boolean } = {}
): ChapterTextKinematics {
  const { reducedMotion = false, isMobile = false } = options;

  if (reducedMotion) {
    return {
      containerTransform: 'translate3d(0px, 0px, 0) scale(1)',
      titleTransform: 'translate3d(0px, 0px, 0) scale(1)',
      titleClipPath: 'none',
      titleOrigin: 'left center',
      subTransform: 'translate3d(0px, 0px, 0)',
      ctaTransform: 'translate3d(0px, 0px, 0) scale(1)',
      badgeTransform: 'translate3d(0px, 0px, 0)',
      rotateDeg: 0,
      skewXDeg: 0,
      clipBottomPct: 0,
    };
  }

  const amp = isMobile ? 0.65 : 1;
  const inMiss = clampProgress(1 - ch.enterCopy);
  const outMiss = clampProgress(1 - ch.exitCopy);
  const titleMiss = clampProgress(1 - ch.titleReveal);
  const subMiss = clampProgress(1 - ch.subtitleOpacity);
  const ctaMiss = clampProgress(1 - ch.ctaOpacity);

  let shiftX = ch.copyShiftX * amp;
  let shiftY = ch.copyShiftY * (isMobile ? 0.52 : 0.62);
  let scale = ch.copyScale;
  let rotateDeg = 0;
  let skewXDeg = 0;
  let titleShiftX = 0;
  let titleShiftY = titleMiss * 14 * (isMobile ? 0.85 : 1);
  let titleScale = 0.985 + ch.titleReveal * 0.015;
  let titleOrigin = 'left bottom';
  let clipBottomPct = 0;
  let subShiftX = 0;
  let subShiftY = subMiss * (isMobile ? 9 : 12);
  let ctaShiftX = 0;
  let ctaShiftY = ctaMiss * (isMobile ? 7 : 10);
  let ctaScale = ch.ctaScale;
  let badgeShiftX = shiftX * 0.45;
  let badgeShiftY = ch.badgeShiftY;

  switch (chapterIndex) {
    case 0: {
      // 01 Smartphones: orbital tilt settle & clockwise vortex release into Viaturas
      rotateDeg = (outMiss * 2.8 - inMiss * 2.2) * amp;
      titleShiftX = (outMiss * 16 - inMiss * 10) * amp;
      titleShiftY = (titleMiss * 10 - outMiss * 14) * amp;
      titleScale = 1 - titleMiss * 0.03 + outMiss * 0.05;
      titleOrigin = 'left center';
      badgeShiftX = (-inMiss * 18 + outMiss * 22) * amp;
      subShiftX = outMiss * 10 * amp;
      ctaShiftX = outMiss * 6 * amp;
      break;
    }
    case 1: {
      // 02 Viaturas: orbital arrival -> automotive acceleration whip (skewX + velocity slip)
      rotateDeg = -inMiss * 2.1 * amp;
      skewXDeg = (outMiss * 5.2 - inMiss * 4.2) * amp;
      titleShiftX = (inMiss * 24 - outMiss * 34) * amp;
      titleShiftY = titleMiss * 6 * amp;
      titleOrigin = 'left bottom';
      // Trailing inertia on subtitle and CTA sells speed momentum
      subShiftX = (inMiss * 36 - outMiss * 22) * amp;
      ctaShiftX = (inMiss * 46 - outMiss * 14) * amp;
      badgeShiftX = (inMiss * 18 - outMiss * 38) * amp;
      break;
    }
    case 2: {
      // 03 Gaming: crisp scale-snap entrance with energetic CTA pop -> dolly depth retreat
      skewXDeg = -inMiss * 3.8 * amp;
      titleScale = 0.91 + ch.titleReveal * 0.09 - outMiss * 0.05;
      titleShiftY = titleMiss * 12 - outMiss * 8;
      titleOrigin = 'left center';
      // Crisp energetic settle when CTA arrives
      ctaScale = 0.88 + ch.ctaOpacity * 0.12;
      ctaShiftY = ctaMiss * 14;
      subShiftX = inMiss * 20 * amp;
      badgeShiftX = inMiss * 14 * amp;
      break;
    }
    case 3: {
      // 04 TVs & Portáteis: macro dolly-out settle (starts slightly magnified) -> crane downward release
      const dollyBoost = inMiss * 0.085;
      scale = 1 + dollyBoost - outMiss * 0.03;
      titleScale = 1 + titleMiss * 0.075;
      titleShiftY = -inMiss * 12 + outMiss * 18;
      titleOrigin = 'left center';
      subShiftY = -inMiss * 6 + subMiss * 10;
      ctaShiftY = ctaMiss * 8 + outMiss * 6;
      break;
    }
    case 4:
    default: {
      // 05 Casas: grounded architectural floor-to-sky rise with baseline clip-path unmask
      shiftY = ch.copyShiftY * (isMobile ? 0.5 : 0.65);
      titleShiftY = titleMiss * (isMobile ? 22 : 28);
      titleScale = 0.99 + ch.titleReveal * 0.01;
      titleOrigin = 'left bottom';
      clipBottomPct = titleMiss * 100;
      subShiftY = subMiss * (isMobile ? 16 : 20);
      ctaShiftY = ctaMiss * (isMobile ? 12 : 16);
      ctaScale = 0.96 + ch.ctaOpacity * 0.04;
      badgeShiftY = inMiss * 14;
      break;
    }
  }

  const safeRotate = Math.abs(rotateDeg) < 0.0001 ? 0 : rotateDeg;
  const safeSkewX = Math.abs(skewXDeg) < 0.0001 ? 0 : skewXDeg;
  const safeClip = Math.abs(clipBottomPct) < 0.0001 ? 0 : clipBottomPct;

  const extras: string[] = [];
  if (Math.abs(safeRotate) > 0.01) extras.push(`rotate(${safeRotate.toFixed(2)}deg)`);
  if (Math.abs(safeSkewX) > 0.01) extras.push(`skewX(${safeSkewX.toFixed(2)}deg)`);
  const extraStr = extras.length > 0 ? ` ${extras.join(' ')}` : '';

  return {
    containerTransform: `translate3d(${shiftX.toFixed(1)}px, ${shiftY.toFixed(1)}px, 0) scale(${scale.toFixed(4)})${extraStr}`,
    titleTransform: `translate3d(${titleShiftX.toFixed(1)}px, ${titleShiftY.toFixed(1)}px, 0) scale(${titleScale.toFixed(4)})`,
    titleClipPath: safeClip > 0.2 ? `inset(0% 0% ${safeClip.toFixed(1)}% 0%)` : 'none',
    titleOrigin,
    subTransform: `translate3d(${subShiftX.toFixed(1)}px, ${subShiftY.toFixed(1)}px, 0)`,
    ctaTransform: `translate3d(${ctaShiftX.toFixed(1)}px, ${ctaShiftY.toFixed(1)}px, 0) scale(${ctaScale.toFixed(3)})`,
    badgeTransform: `translate3d(${badgeShiftX.toFixed(1)}px, ${badgeShiftY.toFixed(1)}px, 0)`,
    rotateDeg: safeRotate,
    skewXDeg: safeSkewX,
    clipBottomPct: safeClip,
  };
}

export interface CasasParallaxZoomState {
  /** Ultra-subtle scroll-driven zoom-in & zoom-out multiplier (1.0 -> 1.032 -> 1.0) */
  scale: number;
  /** Gentle scroll-coupled vertical parallax drift in CSS pixels */
  parallaxY: number;
}

/**
 * Computes an ultra-subtle, high-fidelity zoom-in / zoom-out + vertical parallax curve
 * exclusively driven by scroll/drag progress through Chapter 05 (Casas).
 * Max magnification stays within +3.2% so native image sharpness never degrades.
 */
export function computeCasasParallaxZoom(
  localProgress: number,
  viewportHeight: number,
  reducedMotion = false
): CasasParallaxZoomState {
  if (reducedMotion) {
    return { scale: 1, parallaxY: 0 };
  }
  const p = clampProgress(localProgress);
  const breath = Math.sin(p * Math.PI);
  const easedBreath = breath * breath * (3 - 2 * breath);
  const scale = 1 + easedBreath * 0.032;
  const parallaxY = (0.5 - p) * viewportHeight * 0.022;
  return { scale, parallaxY };
}

export interface ShowcaseExitCurtainState {
  /** Normalized 0..1 curtain rise progress as #presenca glides over pinned Casas */
  progress: number;
  /** Bottom scroll cue & 1px progress hairline fade (clears first as white edge enters) */
  hudOpacity: number;
  hudShiftY: number;
  /** Staggered Casas CTA exit (exits first, sits closest to rising white sheet) */
  ctaOpacity: number;
  ctaShiftY: number;
  ctaScale: number;
  /** Staggered Casas subtitle exit */
  subtitleOpacity: number;
  subtitleShiftY: number;
  /** Staggered Casas title exit (lingers slightly longer for crisp architectural release) */
  titleOpacity: number;
  titleShiftY: number;
  /** Subtle depth recession of the pinned Casas canvas behind the rising white contrast sheet */
  mediaScale: number;
  mediaOffsetYFrac: number;
  mediaOpacity: number;
  /** Soft full-stage obsidian shadow veil deepening dark-to-light contrast */
  veilOpacity: number;
  /** Disable overlay pointer events once the rising curtain takes focus */
  allowPointerEvents: boolean;
}

/**
 * Synchronizes the exit choreography of Chapter 05 (Casas) directly with the physical
 * entry of the white #F8F8F6 editorial sheet (`curtainProgress` 0 -> 1).
 * Keeps Casas 100% visible until the white sheet actually enters, then staggers
 * cue -> CTA -> subtitle -> title out smoothly ahead of the rising rounded edge.
 */
export function computeShowcaseExitCurtainState(
  curtainProgress: number,
  reducedMotion = false,
  isMobile = false
): ShowcaseExitCurtainState {
  const p = clampProgress(curtainProgress);

  if (p <= 0.0005) {
    return {
      progress: 0,
      hudOpacity: 1,
      hudShiftY: 0,
      ctaOpacity: 1,
      ctaShiftY: 0,
      ctaScale: 1,
      subtitleOpacity: 1,
      subtitleShiftY: 0,
      titleOpacity: 1,
      titleShiftY: 0,
      mediaScale: 1,
      mediaOffsetYFrac: 0,
      mediaOpacity: 1,
      veilOpacity: 0,
      allowPointerEvents: true,
    };
  }

  const hudOut = smoothstep(0.0, 0.2, p);
  const ctaOut = smoothstep(0.02, 0.28, p);
  const subOut = smoothstep(0.06, 0.38, p);
  const titleOut = smoothstep(0.1, 0.48, p);
  const depthEase = 1 - Math.pow(1 - p, 1.6);

  if (reducedMotion) {
    return {
      progress: p,
      hudOpacity: clampProgress(1 - hudOut),
      hudShiftY: 0,
      ctaOpacity: clampProgress(1 - ctaOut),
      ctaShiftY: 0,
      ctaScale: 1,
      subtitleOpacity: clampProgress(1 - subOut),
      subtitleShiftY: 0,
      titleOpacity: clampProgress(1 - titleOut),
      titleShiftY: 0,
      mediaScale: 1,
      mediaOffsetYFrac: 0,
      mediaOpacity: 1,
      veilOpacity: depthEase * 0.55,
      allowPointerEvents: p < 0.08,
    };
  }

  const shiftScale = isMobile ? 0.72 : 1;

  return {
    progress: p,
    hudOpacity: clampProgress(1 - hudOut),
    hudShiftY: -hudOut * (isMobile ? 10 : 12),
    ctaOpacity: clampProgress(1 - ctaOut),
    ctaShiftY: -ctaOut * 22 * shiftScale,
    ctaScale: 1 - ctaOut * 0.055,
    subtitleOpacity: clampProgress(1 - subOut),
    subtitleShiftY: -subOut * 28 * shiftScale,
    titleOpacity: clampProgress(1 - titleOut),
    titleShiftY: -titleOut * 36 * shiftScale,
    mediaScale: 1 - depthEase * 0.045,
    mediaOffsetYFrac: -depthEase * 0.042,
    mediaOpacity: 1 - depthEase * 0.14,
    veilOpacity: depthEase * 0.68,
    allowPointerEvents: p < 0.08,
  };
}

export interface SpringState1D {
  value: number;
  velocity: number;
}

export interface SpringStepOptions {
  target: number;
  stiffness: number;
  damping: number;
  dtSec: number;
  maxSubStepSec?: number;
}

/**
 * Unconditionally stable semi-implicit Euler 1D spring integrator with fixed sub-stepping.
 * Prevents overshoot, jitter, or explosion during mobile frame-time spikes (30/60/120Hz).
 */
export function stepSpring1D(
  state: SpringState1D,
  options: SpringStepOptions
): SpringState1D {
  const safeDt = Math.max(0.001, Math.min(0.05, Number.isFinite(options.dtSec) ? options.dtSec : 1 / 60));
  const maxStep = Math.max(0.002, Math.min(0.016, options.maxSubStepSec ?? 1 / 120));
  const steps = Math.max(1, Math.ceil(safeDt / maxStep));
  const h = safeDt / steps;

  let value = Number.isFinite(state.value) ? state.value : 0;
  let velocity = Number.isFinite(state.velocity) ? state.velocity : 0;
  const { target, stiffness, damping } = options;

  for (let i = 0; i < steps; i++) {
    const force = (target - value) * stiffness - velocity * damping;
    velocity += force * h;
    value += velocity * h;
  }

  return { value, velocity };
}

export type ScrollInputModality = 'mouse-wheel' | 'trackpad' | 'touch' | 'keyboard';

export interface ScrollPhysicsProfile {
  modality: ScrollInputModality;
  /** Exponential catch-up rate for ContinuousShowcase story progress */
  storyResponsiveness: number;
  /** Boosted catch-up rate when finger is actively dragging so frames stay glued 1:1 to thumb */
  activeDragResponsiveness: number;
  /** Exponential catch-up rate for Casas -> Quem Somos curtain handoff */
  curtainResponsiveness: number;
  /** Convergence threshold matching modality precision */
  epsilon: number;
  /** Whether subtle mouse-hover parallax drift should apply */
  allowPointerParallax: boolean;
  /** Whether Lenis wheel smoothing should intercept this input modality */
  useLenisSmoothing: boolean;
  /** TopBar tactile spring stiffness & damping tailored per device */
  topBarStiffness: number;
  topBarDamping: number;
  topBarMaxCompress: number;
  topBarReleaseMs: number;
  topBarDragReleaseMs: number;
}

/**
 * Distinguishes discrete notched mouse wheels from high-frequency inertial precision trackpads
 * so each gets purpose-built physics without floaty lag or stepped stutter.
 */
export function classifyWheelInput(
  deltaY: number,
  deltaX = 0,
  deltaMode = 0,
  eventIntervalMs = 100
): 'mouse-wheel' | 'trackpad' {
  // Line (1) or page (2) scroll units come almost exclusively from physical notched wheels
  if (deltaMode !== 0) {
    return 'mouse-wheel';
  }

  const absY = Math.abs(deltaY);
  const absX = Math.abs(deltaX);

  // Diagonal 2-axis scroll is a precision trackpad / Magic Mouse signature
  if (absX > 0.5 && absY > 0.5) {
    return 'trackpad';
  }

  // Fine small pixel deltas (<36px) indicate trackpad gliding or momentum tail
  if (absY < 36) {
    return 'trackpad';
  }

  // Classic hardware mouse-wheel notch signatures (100px / 120px / 40px multiples),
  // including Windows HiDPI (125% / 150% / 175%) & mobile DevTools zoom-scaled wheel steps
  const isClassicNotch =
    absY >= 48 &&
    (Math.abs(absY % 120) < 0.02 ||
      Math.abs(absY % 100) < 0.02 ||
      Math.abs(absY % 40) < 0.02 ||
      Math.abs((absY * 1.5) % 100) < 0.08 ||
      Math.abs((absY * 1.75) % 100) < 0.08 ||
      Math.abs((absY * 1.25) % 100) < 0.08);

  if (isClassicNotch && eventIntervalMs >= 24) {
    return 'mouse-wheel';
  }

  // Sparse large bursts (>=38ms apart, >=44px) behave like stepped wheel clicks
  // (even when browser zoom / mobile viewport scaling produces fractional pixel deltas)
  if (eventIntervalMs >= 38 && absY >= 44) {
    return 'mouse-wheel';
  }

  // Non-integer fractional pixel deltas at high frequency (<38ms) come from OS trackpad scrolling
  if (Math.abs(absY - Math.round(absY)) > 0.01) {
    return 'trackpad';
  }

  return 'trackpad';
}

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'OPTION']);

/**
 * Returns true when a keydown event represents intentional page scroll navigation
 * outside editable form controls.
 */
export function isScrollNavigationKey(
  key: string,
  targetTagName?: string | null,
  isContentEditable = false
): boolean {
  if (isContentEditable) return false;
  if (targetTagName && EDITABLE_TAGS.has(targetTagName.toUpperCase())) {
    return false;
  }

  return (
    key === 'ArrowDown' ||
    key === 'ArrowUp' ||
    key === 'PageDown' ||
    key === 'PageUp' ||
    key === 'Home' ||
    key === 'End' ||
    key === ' ' ||
    key === 'Spacebar'
  );
}

/**
 * Computes deterministic, comfortable scroll pixel deltas for keyboard navigation
 * (arrow steps move meaningfully through video frames instead of sluggish 40px browser defaults).
 */
export function computeKeyboardScrollDelta(
  key: string,
  shiftKey: boolean,
  viewportHeight: number,
  currentScrollY: number,
  maxScroll: number
): number {
  const vh = Math.max(320, Number.isFinite(viewportHeight) ? viewportHeight : 800);
  const safeMax = Math.max(0, Number.isFinite(maxScroll) ? maxScroll : 0);
  const safeY = Math.max(0, Math.min(safeMax, Number.isFinite(currentScrollY) ? currentScrollY : 0));

  switch (key) {
    case 'ArrowDown': {
      const step = Math.round(Math.max(96, Math.min(148, vh * 0.145)));
      return Math.min(step, safeMax - safeY);
    }
    case 'ArrowUp': {
      const step = Math.round(Math.max(96, Math.min(148, vh * 0.145)));
      return -Math.min(step, safeY);
    }
    case 'PageDown': {
      const step = Math.round(vh * 0.84);
      return Math.min(step, safeMax - safeY);
    }
    case 'PageUp': {
      const step = Math.round(vh * 0.84);
      return -Math.min(step, safeY);
    }
    case ' ':
    case 'Spacebar': {
      const step = Math.round(vh * 0.84);
      return shiftKey ? -Math.min(step, safeY) : Math.min(step, safeMax - safeY);
    }
    case 'Home':
      return -safeY;
    case 'End':
      return safeMax - safeY;
    default:
      return 0;
  }
}

/**
 * Returns purpose-built damping, drag-locking, Lenis ownership, and TopBar spring tuning
 * for each detected navigation device (`mouse-wheel`, `trackpad`, `touch`, `keyboard`).
 */
export function getScrollPhysicsProfile(
  modality: ScrollInputModality,
  options: { hasLenis?: boolean; reducedMotion?: boolean; isTouchDragging?: boolean } = {}
): ScrollPhysicsProfile {
  const { hasLenis = false, reducedMotion = false, isTouchDragging = false } = options;

  let profile: ScrollPhysicsProfile;

  switch (modality) {
    case 'touch':
      profile = {
        modality: 'touch',
        // Tight tactile thumb response on 60/120Hz phones + smooth inertial coast on flick
        storyResponsiveness: isTouchDragging ? 38 : 26,
        activeDragResponsiveness: 38,
        curtainResponsiveness: isTouchDragging ? 35 : 24,
        epsilon: 0.00018,
        allowPointerParallax: false,
        useLenisSmoothing: false,
        topBarStiffness: 390,
        topBarDamping: 18,
        topBarMaxCompress: 0.9,
        topBarReleaseMs: 0,
        topBarDragReleaseMs: 0,
      };
      break;
    case 'trackpad':
      profile = {
        modality: 'trackpad',
        storyResponsiveness: 23,
        activeDragResponsiveness: 23,
        curtainResponsiveness: 22,
        epsilon: 0.0002,
        allowPointerParallax: true,
        useLenisSmoothing: false,
        topBarStiffness: 360,
        topBarDamping: 19,
        topBarMaxCompress: 0.85,
        topBarReleaseMs: 0,
        topBarDragReleaseMs: 0,
      };
      break;
    case 'keyboard':
      profile = {
        modality: 'keyboard',
        storyResponsiveness: 21,
        activeDragResponsiveness: 21,
        curtainResponsiveness: 21,
        epsilon: 0.00018,
        allowPointerParallax: false,
        useLenisSmoothing: false,
        topBarStiffness: 380,
        topBarDamping: 20,
        topBarMaxCompress: 0.58,
        topBarReleaseMs: 0,
        topBarDragReleaseMs: 0,
      };
      break;
    case 'mouse-wheel':
    default:
      profile = {
        modality: 'mouse-wheel',
        // Follow Lenis wheel curve tightly (zero double-damping lag on desktop monitors)
        storyResponsiveness: hasLenis ? 36 : 17,
        activeDragResponsiveness: hasLenis ? 36 : 17,
        curtainResponsiveness: hasLenis ? 33 : 16,
        epsilon: 0.00025,
        allowPointerParallax: true,
        useLenisSmoothing: true,
        topBarStiffness: 340,
        topBarDamping: 16,
        topBarMaxCompress: 1.0,
        topBarReleaseMs: 0,
        topBarDragReleaseMs: 0,
      };
      break;
  }

  if (reducedMotion) {
    return {
      ...profile,
      epsilon: 0,
      allowPointerParallax: false,
      useLenisSmoothing: false,
    };
  }

  return profile;
}

export interface RailEdgeFades {
  left: number;
  right: number;
}

/**
 * Computes smooth 0..1 opacities for left and right lateral fade shadows on a horizontally
 * scrollable card rail, hiding shadows automatically when the rail fits without overflow.
 */
export function computeRailEdgeFades(
  scrollLeft: number,
  scrollWidth: number,
  clientWidth: number,
  rampPx = 28
): RailEdgeFades {
  const maxScroll = scrollWidth - clientWidth;
  if (!Number.isFinite(maxScroll) || maxScroll <= 4) {
    return { left: 0, right: 0 };
  }
  const safeRamp = Math.max(1, rampPx);
  const clampedLeft = Math.max(0, Math.min(maxScroll, Number.isFinite(scrollLeft) ? scrollLeft : 0));
  return {
    left: clampProgress(clampedLeft / safeRamp),
    right: clampProgress((maxScroll - clampedLeft) / safeRamp),
  };
}

