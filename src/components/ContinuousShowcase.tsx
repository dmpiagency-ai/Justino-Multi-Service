import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUpRight } from 'lucide-react';
import {
  MEDIA_CHAPTERS,
  type MediaChapterConfig,
  type MediaChapterId,
} from '../data/chapters';
import {
  clampProgress,
  computeCasasParallaxZoom,
  computeChapterTextKinematics,
  computeContinuousStoryFrame,
  computeCoverDrawRect,
  computeDirectShowcaseProgress,
  computeMobilePortraitDrawRect,
  computeShowcaseExitCurtainState,
  computeSubFrameBlend,
  formatFrameUrl,
  getChapterAnchorProgress,
  getScrollPhysicsProfile,
  lerpProgress,
  progressToFrameIndex,
  resolveChapterCtaUrl,
  resolveHysteresisChapterIndex,
  stepResponsiveScrollProgress,
  type CoverDrawRect,
  type TransitionKind,
} from '../utils/scrolly';
import { getScrollInputState, subscribeScrollInput } from '../utils/scrollInput';
import {
  buildProgressiveFrameOrder,
  FrameBudgetWatchdog,
  getEvictableChapterIndices,
  MovingAverageFrameGuard,
  type AdaptiveRenderBudget,
} from '../utils/deviceTier';
import {
  MEDIA_BASE_URL,
  mapLogicalToSourceFrameIndex,
  resolveEffectiveFrameCount,
  resolveMediaAssetUrl,
} from '../config/media';
import {
  createWebGLHeroEnhancer,
  resolveHeroEnhancerParams,
  type WebGLHeroEnhancer,
} from '../utils/heroEnhancer';

interface ChapterManifest {
  id: string;
  frameCount: number;
  framesPath: string;
  mobileFramesPath?: string;
  posterPath: string | null;
  videoPath: string | null;
}

interface ContinuousShowcaseProps {
  reducedMotion: boolean;
  budget: AdaptiveRenderBudget;
  hasSmoothWheel?: boolean;
  vipUrl: string;
  onActiveChapterChange: (chapterIndex: number) => void;
  onSelectTarget: (targetId: string) => void;
}

type FrameSource = ImageBitmap | HTMLImageElement;

interface ChapterRuntime {
  manifest: ChapterManifest | null;
  frames: Array<FrameSource | null>;
  poster: FrameSource | null;
  frameCount: number;
  sourceFrameCount: number;
  loadToken: number;
  keyframesLoaded: boolean;
  loadedAll: boolean;
  decodeRevision: number;
}

const AMBIENT_GLOWS: Record<MediaChapterConfig['ambientHue'], string> = {
  neutral: 'radial-gradient(ellipse 68% 58% at 68% 50%, rgba(247, 244, 239, 0.055), transparent 72%)',
  cobalt: 'radial-gradient(ellipse 68% 58% at 68% 50%, rgba(145, 175, 225, 0.065), transparent 72%)',
  ice: 'radial-gradient(ellipse 68% 58% at 68% 50%, rgba(175, 200, 235, 0.07), transparent 72%)',
  amber: 'radial-gradient(ellipse 68% 58% at 68% 50%, rgba(220, 185, 145, 0.06), transparent 72%)',
  warm: 'radial-gradient(ellipse 68% 58% at 68% 50%, rgba(235, 205, 170, 0.065), transparent 72%)',
};

const CHAPTER_TAGLINE_EMPHASIS: Record<MediaChapterId, string> = {
  smartphones: 'preço imperdível',
  viaturas: 'documentação em dia',
  gaming: 'diversão sem limites',
  'casa-tech': 'ecrã de cinema',
  imoveis: 'sem gastar demais',
};

const MOBILE_PORTRAIT_FRAMING: Record<
  MediaChapterId,
  { verticalBias: number; liftRatio: number }
> = {
  smartphones: { verticalBias: 0.2, liftRatio: -0.105 },
  viaturas: { verticalBias: 0.35, liftRatio: -0.045 },
  gaming: { verticalBias: 0.3, liftRatio: -0.065 },
  'casa-tech': { verticalBias: 0.15, liftRatio: -0.155 },
  imoveis: { verticalBias: 0.36, liftRatio: -0.095 },
};

function renderBrandLogotypeTitle(chapter: MediaChapterConfig) {
  return (
    <>
      <span>{chapter.title}</span>
      <span className="text-[#D91B7A] tracking-normal">.</span>
    </>
  );
}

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

function releaseFrameSource(source: FrameSource | null) {
  if (!source) return;
  if ('close' in source && typeof source.close === 'function') {
    try {
      source.close();
    } catch {
      // Ignore already-closed ImageBitmap
    }
    return;
  }
  if ('src' in source) {
    try {
      source.src = '';
    } catch {
      // Ignore detached image cleanup errors
    }
  }
}

function loadImageElement(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    if (/^https?:\/\//i.test(url)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(
          () => resolve(img),
          () => resolve(img)
        );
      } else {
        resolve(img);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

interface MasterFramesManifest {
  chapters?: Record<string, ChapterManifest>;
}

async function decodeBitmap(url: string, maxHeight = 1280): Promise<FrameSource | null> {
  // Fast path: fetch + createImageBitmap(blob) decodes WebP off the main thread
  // (no Image element round-trip, no double decode, no scroll jank while preloading on phones).
  if (typeof createImageBitmap === 'function' && typeof fetch === 'function') {
    try {
      const res = await fetch(url, { credentials: 'omit', cache: 'force-cache' });
      if (!res.ok) return null;
      const blob = await res.blob();
      // On weak/mobile tiers, decode 9:16 frame assets directly to target pixel ceiling in C++
      // (~44% less RAM & GPU texture bandwidth while keeping all 60 original frames at 60fps).
      if (maxHeight > 0 && maxHeight < 1280 && url.includes('/frames/')) {
        try {
          const targetW = Math.max(2, Math.round((maxHeight * 9) / 16));
          return await createImageBitmap(blob, {
            resizeWidth: targetW,
            resizeHeight: maxHeight,
            resizeQuality: 'medium',
          });
        } catch {
          // Older Safari / mobile WebViews without resize options support fall back cleanly
        }
      }
      return await createImageBitmap(blob);
    } catch {
      // Fall back to <img> decode (older Safari, CORS-restricted CDNs)
    }
  }

  const img = await loadImageElement(url);
  if (!img) return null;
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(img);
      img.src = '';
      return bmp;
    } catch {
      return img;
    }
  }
  return img;
}

function getSourceDims(source: FrameSource): [number, number] {
  if ('naturalWidth' in source) {
    return [source.naturalWidth || source.width, source.naturalHeight || source.height];
  }
  return [source.width, source.height];
}

function pickNearestFrame(
  runtime: ChapterRuntime,
  localProgress: number
): { source: FrameSource | null; frameIdx: number } {
  if (runtime.frameCount > 0 && runtime.frames.length > 0) {
    const idx = progressToFrameIndex(localProgress, runtime.frameCount);
    const exact = runtime.frames[idx];
    if (exact) return { source: exact, frameIdx: idx };

    for (let offset = 1; offset < runtime.frames.length; offset++) {
      if (idx - offset >= 0 && runtime.frames[idx - offset]) {
        return { source: runtime.frames[idx - offset], frameIdx: idx - offset };
      }
      if (idx + offset < runtime.frames.length && runtime.frames[idx + offset]) {
        return { source: runtime.frames[idx + offset], frameIdx: idx + offset };
      }
    }
  }
  return { source: runtime.poster, frameIdx: -1 };
}

/** Sub-frame interpolation resolution (crossfade steps between two adjacent film frames). */
const FRAME_BLEND_STEPS = 48;

interface PickedFrames {
  source: FrameSource | null;
  frameIdx: number;
  blendSource: FrameSource | null;
  blendIdx: number;
  blendT: number;
}

/**
 * Adaptive sub-frame temporal crossfade between adjacent decoded frames (`i0` -> `i1`)
 * strictly when `0.04 < blend < 0.96`, eliminating frame-by-frame stepping on slow 120Hz drags
 * while snapping cleanly to a single crisp drawImage near integer frames or when disabled.
 * Writes into `out` when provided to avoid per-frame object allocations inside rAF.
 */
function pickBlendedFrames(
  runtime: ChapterRuntime,
  localProgress: number,
  allowBlend: boolean,
  out?: PickedFrames
): PickedFrames {
  const target: PickedFrames = out ?? {
    source: null,
    frameIdx: -1,
    blendSource: null,
    blendIdx: -1,
    blendT: 0,
  };
  const count = runtime.frameCount;
  if (allowBlend && count > 1 && runtime.frames.length === count) {
    const { i0, i1, blend } = computeSubFrameBlend(localProgress, count);
    if (blend > 0.04 && blend < 0.96 && i1 !== i0) {
      const a = runtime.frames[i0];
      const b = runtime.frames[i1];
      if (a && b) {
        const q = Math.round(blend * FRAME_BLEND_STEPS) / FRAME_BLEND_STEPS;
        if (q > 0.04 && q < 0.96) {
          target.source = a;
          target.frameIdx = i0;
          target.blendSource = b;
          target.blendIdx = i1;
          target.blendT = q;
          return target;
        }
      }
    }
  }
  const nearest = pickNearestFrame(runtime, localProgress);
  target.source = nearest.source;
  target.frameIdx = nearest.frameIdx;
  target.blendSource = null;
  target.blendIdx = -1;
  target.blendT = 0;
  return target;
}

function blendSignature(p: PickedFrames): string {
  return p.blendSource ? `${p.frameIdx}~${p.blendIdx}:${Math.round(p.blendT * FRAME_BLEND_STEPS)}` : `${p.frameIdx}`;
}

/** Draws `source`, then crossfades `blend` on top with weight `t` (respects outer globalAlpha). */
function blitBlended(
  targetCtx: CanvasRenderingContext2D,
  source: FrameSource,
  blend: FrameSource | null,
  t: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number
) {
  targetCtx.drawImage(source, dx, dy, dw, dh);
  if (blend && t > 0.001) {
    const base = targetCtx.globalAlpha;
    targetCtx.globalAlpha = base * t;
    targetCtx.drawImage(blend, dx, dy, dw, dh);
    targetCtx.globalAlpha = base;
  }
}

/** Writes inline styles only when the value actually changed (avoids per-frame style invalidation). */
const inlineStyleCache = new WeakMap<HTMLElement, Record<string, string>>();
type WritableStyleProp =
  | 'opacity'
  | 'transform'
  | 'visibility'
  | 'pointerEvents'
  | 'willChange'
  | 'clipPath'
  | 'transformOrigin';
function writeStyle(el: HTMLElement, prop: WritableStyleProp, value: string) {
  let cache = inlineStyleCache.get(el);
  if (!cache) {
    cache = {};
    inlineStyleCache.set(el, cache);
  }
  if (cache[prop] === value) return;
  cache[prop] = value;
  el.style[prop] = value;
}

function yieldForTouchResponsiveness(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function yieldForIdleDecode(timeoutMs: number): Promise<void> {
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    return new Promise((resolve) => {
      (window as Window & { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback(
        () => resolve(),
        { timeout: timeoutMs }
      );
    });
  }
  return yieldForTouchResponsiveness(Math.min(16, timeoutMs));
}

interface MatchCutVectors {
  outScale: number;
  outOffsetX: number;
  outOffsetY: number;
  outRotateRad: number;
  inScale: number;
  inOffsetX: number;
  inOffsetY: number;
  inRotateRad: number;
  bridgeRgba: string;
}

/**
 * Computes coupled optical camera physics giving every chapter boundary its own signature:
 * - 01 -> 02 (`orbital-lens-blend`): dynamic orbital rotation + deep portal blend
 * - 02 -> 03 (`velocity-light-sweep`): automotive speed surge + horizontal headlight flare sweep
 * - 03 -> 04 (`dolly-pullback-match`): continuous optical dolly-out match (KEPT)
 * - 04 -> 05 (`architectural-tilt-rise`): vertical crane tilt-up reveal (KEPT)
 */
function computeMatchCutVectors(
  kind: TransitionKind,
  t: number,
  w: number,
  h: number,
  isDesktop: boolean
): MatchCutVectors {
  const inv = 1 - t;

  if (kind === 'orbital-lens-blend') {
    // 01 Smartphones -> 02 Viaturas: dynamic orbital twist & vortex zoom portal
    const easeOut = 1 - Math.pow(1 - t, 2.2);
    const easeIn = Math.pow(t, 1.4);
    return {
      outScale: 1 + easeIn * 0.36,
      outOffsetX: -easeIn * w * (isDesktop ? 0.05 : 0.04),
      outOffsetY: -easeIn * h * 0.03,
      outRotateRad: -easeIn * 0.145, // ~ -8.3° sleek orbital exit twist
      inScale: 0.84 + easeOut * 0.16,
      inOffsetX: (1 - easeOut) * w * (isDesktop ? 0.04 : 0.03),
      inOffsetY: (1 - easeOut) * h * 0.035,
      inRotateRad: (1 - easeOut) * 0.085, // ~ +4.9° surging straight into lock-in
      bridgeRgba: '176, 206, 245',
    };
  }

  if (kind === 'velocity-light-sweep') {
    // 02 Viaturas -> 03 Gaming: crisp automotive acceleration whip with headlight streak handoff
    const travelX = w * (isDesktop ? 0.18 : 0.22);
    const whipOut = Math.pow(t, 1.65);
    const whipIn = 1 - Math.pow(1 - t, 2.0);
    return {
      outScale: 1 + whipOut * 0.16,
      outOffsetX: -whipOut * travelX,
      outOffsetY: whipOut * h * 0.015,
      outRotateRad: -whipOut * 0.028,
      inScale: 1.13 - whipIn * 0.13,
      inOffsetX: (1 - whipIn) * travelX * 0.92,
      inOffsetY: -(1 - whipIn) * h * 0.015,
      inRotateRad: (1 - whipIn) * 0.026,
      bridgeRgba: '164, 210, 255',
    };
  }

  if (kind === 'dolly-pullback-match') {
    // 03 Gaming -> 04 TVs & Portáteis: continuous optical dolly-out matching the laptop dolly-out film (KEPT)
    return {
      outScale: 1 - t * 0.14,
      outOffsetX: 0,
      outOffsetY: -t * h * 0.03,
      outRotateRad: 0,
      inScale: 1.22 - t * 0.22,
      inOffsetX: 0,
      inOffsetY: inv * h * 0.025,
      inRotateRad: 0,
      bridgeRgba: '226, 198, 162',
    };
  }

  // 04 TVs & Portáteis -> 05 Casas: vertical architectural crane tilt-up into warm evening light (KEPT)
  const travelY = h * (isDesktop ? 0.12 : 0.1);
  return {
    outScale: 1 - t * 0.07,
    outOffsetX: 0,
    outOffsetY: t * travelY,
    outRotateRad: 0,
    inScale: 1.06 - t * 0.06,
    inOffsetX: 0,
    inOffsetY: -inv * travelY,
    inRotateRad: 0,
    bridgeRgba: '238, 206, 166',
  };
}

interface CachedPerimeterVignette {
  key: string;
  edgeW: number;
  edgeH: number;
  leftV: CanvasGradient;
  rightV: CanvasGradient;
  topV: CanvasGradient;
  botV: CanvasGradient;
}
const perimeterVignetteCache = new WeakMap<CanvasRenderingContext2D, CachedPerimeterVignette>();

function getPerimeterVignette(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number
): CachedPerimeterVignette {
  const key = `${w}x${h}`;
  const existing = perimeterVignetteCache.get(ctx);
  if (existing && existing.key === key) return existing;

  const edgeW = Math.round(w * 0.16);
  const leftV = ctx.createLinearGradient(0, 0, edgeW, 0);
  leftV.addColorStop(0, 'rgba(13, 14, 16, 0.72)');
  leftV.addColorStop(1, 'rgba(13, 14, 16, 0)');

  const rightV = ctx.createLinearGradient(w - edgeW, 0, w, 0);
  rightV.addColorStop(0, 'rgba(13, 14, 16, 0)');
  rightV.addColorStop(1, 'rgba(13, 14, 16, 0.72)');

  const edgeH = Math.round(h * 0.14);
  const topV = ctx.createLinearGradient(0, 0, 0, edgeH);
  topV.addColorStop(0, 'rgba(13, 14, 16, 0.72)');
  topV.addColorStop(1, 'rgba(13, 14, 16, 0)');

  const botV = ctx.createLinearGradient(0, h - edgeH, 0, h);
  botV.addColorStop(0, 'rgba(13, 14, 16, 0)');
  botV.addColorStop(1, 'rgba(13, 14, 16, 0.72)');

  const next: CachedPerimeterVignette = { key, edgeW, edgeH, leftV, rightV, topV, botV };
  perimeterVignetteCache.set(ctx, next);
  return next;
}

/**
 * Renders signature optical atmosphere per transition:
 * - `orbital-lens-blend`: concentric sweeping lens ring + radial portal flare
 * - `velocity-light-sweep`: sweeping horizontal anamorphic headlight streak across the frame
 * - `dolly-pullback-match` / `architectural-tilt-rise`: classic velvet obsidian bloom
 */
function drawMatchCutAtmosphere(
  ctx: CanvasRenderingContext2D,
  kind: TransitionKind,
  progress: number,
  bridgeRgba: string,
  peak: number,
  w: number,
  h: number,
  isDesktop: boolean
) {
  if (peak <= 0.01) return;

  ctx.save();
  const cx = isDesktop ? w * 0.66 : w * 0.5;
  const cy = h * 0.46;

  if (kind === 'orbital-lens-blend') {
    // Sweeping orbital radial portal glow
    const maxR = Math.max(w, h) * 0.72;
    const glow = ctx.createRadialGradient(cx, cy, maxR * 0.06, cx, cy, maxR);
    glow.addColorStop(0, `rgba(${bridgeRgba}, ${(peak * 0.14).toFixed(3)})`);
    glow.addColorStop(0.45, `rgba(247, 244, 239, ${(peak * 0.045).toFixed(3)})`);
    glow.addColorStop(1, 'rgba(13, 14, 16, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // Sleek rotating orbital lens arc (dynamic kinetic signature linking phone -> car)
    const arcRadius = Math.min(w, h) * (0.28 + progress * 0.24);
    const startAngle = -Math.PI * 0.65 + progress * Math.PI * 1.45;
    ctx.strokeStyle = `rgba(247, 244, 239, ${(peak * 0.28).toFixed(3)})`;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(cx, cy, arcRadius, startAngle, startAngle + Math.PI * 0.62);
    ctx.stroke();

    const innerRadius = arcRadius * 0.76;
    ctx.strokeStyle = `rgba(${bridgeRgba}, ${(peak * 0.2).toFixed(3)})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, innerRadius, startAngle + Math.PI, startAngle + Math.PI * 1.52);
    ctx.stroke();
  } else if (kind === 'velocity-light-sweep') {
    // Sweeping horizontal anamorphic headlight streak gliding from car -> gaming
    const sweepX = -w * 0.25 + progress * (w * 1.5);
    const streakW = Math.max(240, w * 0.42);
    const streakGrad = ctx.createLinearGradient(sweepX - streakW * 0.5, 0, sweepX + streakW * 0.5, 0);
    streakGrad.addColorStop(0, 'rgba(164, 210, 255, 0)');
    streakGrad.addColorStop(0.5, `rgba(218, 234, 255, ${(peak * 0.17).toFixed(3)})`);
    streakGrad.addColorStop(1, 'rgba(164, 210, 255, 0)');
    ctx.fillStyle = streakGrad;
    ctx.fillRect(sweepX - streakW * 0.5, 0, streakW, h);

    // Razor-thin horizontal cinema lens flare line along vehicle beltline
    const lineY = Math.round(h * 0.52);
    const flare = ctx.createLinearGradient(0, lineY, w, lineY);
    flare.addColorStop(0, 'rgba(218, 234, 255, 0)');
    flare.addColorStop(Math.max(0.05, Math.min(0.95, progress)), `rgba(247, 244, 239, ${(peak * 0.48).toFixed(3)})`);
    flare.addColorStop(1, 'rgba(218, 234, 255, 0)');
    ctx.fillStyle = flare;
    ctx.fillRect(0, lineY - 1, w, 2);

    // Soft ambient automotive bloom
    const glow = ctx.createRadialGradient(sweepX, lineY, 0, sweepX, lineY, Math.max(w, h) * 0.52);
    glow.addColorStop(0, `rgba(${bridgeRgba}, ${(peak * 0.12).toFixed(3)})`);
    glow.addColorStop(1, 'rgba(13, 14, 16, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
  } else {
    // Classic velvet optical depth bloom for dolly-pullback-match & architectural-tilt-rise
    const radius = Math.max(w, h) * 0.68;
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    glow.addColorStop(0, `rgba(${bridgeRgba}, ${(peak * 0.085).toFixed(3)})`);
    glow.addColorStop(0.55, `rgba(${bridgeRgba}, ${(peak * 0.025).toFixed(3)})`);
    glow.addColorStop(1, 'rgba(13, 14, 16, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
  }

  // Continuous cached perimeter depth vignette (modulated cleanly via globalAlpha = peak)
  const v = getPerimeterVignette(ctx, w, h);
  ctx.save();
  ctx.globalAlpha = peak;
  ctx.fillStyle = v.leftV;
  ctx.fillRect(0, 0, v.edgeW, h);
  ctx.fillStyle = v.rightV;
  ctx.fillRect(w - v.edgeW, 0, v.edgeW, h);
  ctx.fillStyle = v.topV;
  ctx.fillRect(0, 0, w, v.edgeH);
  ctx.fillStyle = v.botV;
  ctx.fillRect(0, h - v.edgeH, w, v.edgeH);
  ctx.restore();

  ctx.restore();
}

/**
 * Single unified, pinned 100svh dark-studio cinema showcase spanning Chapters 01–05.
 * Each chapter boundary carries its own bespoke optical transition:
 * - 01->02: orbital-lens-blend | 02->03: velocity-light-sweep
 * - 03->04: dolly-pullback-match | 04->05: architectural-tilt-rise
 */
export function ContinuousShowcase({
  reducedMotion,
  budget,
  hasSmoothWheel,
  vipUrl,
  onActiveChapterChange,
  onSelectTarget,
}: ContinuousShowcaseProps) {
  const trackRef = useRef<HTMLElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const desktopCopyRefs = useRef<Array<HTMLDivElement | null>>([]);
  const desktopTitleRefs = useRef<Array<HTMLHeadingElement | null>>([]);
  const desktopSubRefs = useRef<Array<HTMLDivElement | null>>([]);
  const desktopCtaRefs = useRef<Array<HTMLAnchorElement | null>>([]);
  const mobileCopyRefs = useRef<Array<HTMLDivElement | null>>([]);
  const mobileTitleRefs = useRef<Array<HTMLHeadingElement | null>>([]);
  const mobileSubRefs = useRef<Array<HTMLDivElement | null>>([]);
  const mobileCtaRefs = useRef<Array<HTMLDivElement | null>>([]);
  const liveProgressBarRef = useRef<HTMLDivElement | null>(null);
  const bottomHudRef = useRef<HTMLDivElement | null>(null);
  const bottomCueRef = useRef<HTMLDivElement | null>(null);
  const exitVeilRef = useRef<HTMLDivElement | null>(null);
  const ambientGlowFromRef = useRef<HTMLDivElement | null>(null);
  const ambientGlowToRef = useRef<HTMLDivElement | null>(null);

  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [manifestsVersion, setManifestsVersion] = useState<number>(0);
  const [enhancerMode, setEnhancerMode] = useState<'webgl-cas' | '2d-native'>('2d-native');

  const activeIndexRef = useRef<number>(0);
  const wakePreloaderRef = useRef<() => void>(() => {});

  const onActiveChangeRef = useRef(onActiveChapterChange);
  onActiveChangeRef.current = onActiveChapterChange;

  const budgetRef = useRef(budget);
  budgetRef.current = budget;

  const hasSmoothWheelRef = useRef(hasSmoothWheel ?? budget.useSmoothWheel);
  hasSmoothWheelRef.current = hasSmoothWheel ?? budget.useSmoothWheel;

  const wakeLoopRef = useRef<() => void>(() => {});
  const isVisibleRef = useRef<boolean>(true);

  const runtimesRef = useRef<ChapterRuntime[]>(
    MEDIA_CHAPTERS.map(() => ({
      manifest: null,
      frames: [],
      poster: null,
      frameCount: 0,
      sourceFrameCount: 0,
      loadToken: 0,
      keyframesLoaded: false,
      loadedAll: false,
      decodeRevision: 0,
    }))
  );

  const animRef = useRef({
    targetProgress: 0,
    currentProgress: 0,
    targetCurtainProgress: 0,
    currentCurtainProgress: 0,
    mouseX: 0,
    mouseY: 0,
    smoothMouseX: 0,
    smoothMouseY: 0,
    motionMix: 0,
    lastReportedIndex: 0,
    needsDraw: true,
    forceCanvasDraw: true,
    lastCanvasSignature: '',
    lastProgressRailBar: -1,
    lastProgressBar: -1,
    lastGlowFromBg: '',
    lastGlowToBg: '',
    hiddenDesktopChapters: [false, true, true, true, true] as boolean[],
    hiddenMobileChapters: [false, true, true, true, true] as boolean[],
  });
  const trackMetricsRef = useRef({
    trackTop: 0,
    storyDistance: 1,
    curtainDistance: 1,
  });
  const progressRailElRef = useRef<HTMLElement | null>(null);

  // Clean up all decoded ImageBitmaps / HTMLImageElements on unmount
  useEffect(() => {
    const runtimes = runtimesRef.current;
    return () => {
      for (const rt of runtimes) {
        for (let i = 0; i < rt.frames.length; i++) {
          releaseFrameSource(rt.frames[i]);
          rt.frames[i] = null;
        }
        releaseFrameSource(rt.poster);
        rt.poster = null;
      }
    };
  }, []);

  // 1. Single-request Master Manifest + Preloaded Frame-0 Poster boot (opens light & fast like a PDF)
  useEffect(() => {
    let cancelled = false;

    const applyChapterManifest = (idx: number, data: ChapterManifest) => {
      const chapter = MEDIA_CHAPTERS[idx];
      const rt = runtimesRef.current[idx];
      rt.manifest = data;
      const sourceCount = data.frameCount > 0 ? data.frameCount : 0;
      rt.sourceFrameCount = sourceCount;
      rt.frameCount = resolveEffectiveFrameCount(sourceCount, chapter.targetFrames);
    };

    const ensureSingleManifest = async (idx: number) => {
      const rt = runtimesRef.current[idx];
      if (rt.manifest) return;
      const chapter = MEDIA_CHAPTERS[idx];
      try {
        const manifestUrl = resolveMediaAssetUrl(chapter.manifestPath, MEDIA_BASE_URL);
        const res = await fetch(manifestUrl, { cache: 'default' });
        if (res.ok) {
          const data = (await res.json()) as ChapterManifest;
          if (!cancelled) applyChapterManifest(idx, data);
        }
      } catch {
        // Silently fall back to studio poster
      }
    };

    const decodeChapterPoster = async (idx: number) => {
      const chapter = MEDIA_CHAPTERS[idx];
      const rt = runtimesRef.current[idx];
      if (rt.poster) return;
      const posterUrl = rt.manifest?.posterPath
        ? resolveMediaAssetUrl(rt.manifest.posterPath, MEDIA_BASE_URL)
        : chapter.posterPath;
      const posterBmp = await decodeBitmap(posterUrl, budgetRef.current.maxDecodeHeight);
      if (!cancelled && posterBmp) {
        rt.poster = posterBmp;
        rt.decodeRevision += 1;
        animRef.current.needsDraw = true;
        animRef.current.forceCanvasDraw = true;
        wakeLoopRef.current();
      }
    };

    const init = async () => {
      // Load all 5 chapter descriptors in ONE preloaded 1.5 KB JSON fetch (zero 5x waterfall)
      const masterPromise = (async () => {
        try {
          const masterUrl = resolveMediaAssetUrl('/frames/manifest.json', MEDIA_BASE_URL);
          const res = await fetch(masterUrl, { cache: 'default' });
          if (res.ok) {
            const master = (await res.json()) as MasterFramesManifest;
            if (!cancelled && master.chapters) {
              MEDIA_CHAPTERS.forEach((ch, idx) => {
                const entry = master.chapters?.[ch.id];
                if (entry) applyChapterManifest(idx, entry);
              });
              return true;
            }
          }
        } catch {
          // Fall back to individual chapter manifest below
        }
        return false;
      })();

      // Decode preloaded Chapter 0 poster in parallel with master manifest parse
      const ch0PreloadedPosterUrl = resolveMediaAssetUrl(
        '/frames/smartphones/poster.webp',
        MEDIA_BASE_URL
      );
      const [hasMaster, preloadedPoster] = await Promise.all([
        masterPromise,
        decodeBitmap(ch0PreloadedPosterUrl, budgetRef.current.maxDecodeHeight),
      ]);
      if (cancelled) {
        releaseFrameSource(preloadedPoster);
        return;
      }

      if (preloadedPoster) {
        const rt0 = runtimesRef.current[0];
        rt0.poster = preloadedPoster;
        rt0.decodeRevision += 1;
        animRef.current.needsDraw = true;
        animRef.current.forceCanvasDraw = true;
        wakeLoopRef.current();
      }

      if (!hasMaster) {
        await ensureSingleManifest(0);
      }
      await decodeChapterPoster(0);
      if (cancelled) return;
      setManifestsVersion((v) => v + 1);

      // Let Chapter 0 Pass-1 keyframes take 100% network priority first, then warm posters 1..4 quietly
      await yieldForTouchResponsiveness(budgetRef.current.isMobileViewport ? 220 : 50);
      for (let i = 1; i < MEDIA_CHAPTERS.length; i++) {
        if (cancelled) return;
        if (!hasMaster) {
          await ensureSingleManifest(i);
        }
        await yieldForTouchResponsiveness(budgetRef.current.isMobileViewport ? 90 : 20);
        await decodeChapterPoster(i);
      }
      if (!cancelled && !hasMaster) {
        setManifestsVersion((v) => v + 1);
      }
    };

    void init();
    return () => {
      cancelled = true;
    };
  }, []);

  // 2A. Eviction strictly outside retentionRadius + wake persistent preloader without cancelling active/neighbor work
  useEffect(() => {
    activeIndexRef.current = activeIndex;
    if (manifestsVersion === 0) return;

    const evictIndices = getEvictableChapterIndices(
      activeIndex,
      MEDIA_CHAPTERS.length,
      budgetRef.current.retentionRadius
    );
    for (const evictIdx of evictIndices) {
      const rt = runtimesRef.current[evictIdx];
      if (!rt || (rt.frames.length === 0 && !rt.keyframesLoaded && !rt.loadedAll)) continue;
      for (let i = 0; i < rt.frames.length; i++) {
        releaseFrameSource(rt.frames[i]);
        rt.frames[i] = null;
      }
      rt.frames = [];
      rt.loadToken += 1;
      rt.keyframesLoaded = false;
      rt.loadedAll = false;
      rt.decodeRevision += 1;
    }
    wakePreloaderRef.current();
  }, [activeIndex, manifestsVersion, budget.retentionRadius]);

  // 2B. Persistent Windowed Preloader (Active N & N+1/N-1):
  //     Never discards in-flight Pass-2 frames on activeIndex flips within retentionRadius,
  //     and keeps Pass-2 gently decoding (1 frame/batch, 16ms yield) during touch drag,
  //     prioritizing frames nearest to live localProgress and chapter seam endpoints.
  useEffect(() => {
    if (manifestsVersion === 0) return;
    let unmounted = false;
    let pumping = false;
    let repumpRequested = false;

    const getPriorityIndices = (centerIdx: number, retentionRadius: number): number[] =>
      [centerIdx, centerIdx + 1, centerIdx - 1].filter(
        (i, pos, arr) =>
          i >= 0 &&
          i < MEDIA_CHAPTERS.length &&
          Math.abs(i - centerIdx) <= retentionRadius &&
          arr.indexOf(i) === pos
      );

    const pickPass2Batch = (
      idx: number,
      rt: ChapterRuntime,
      decodeOrder: number[],
      effectiveCount: number,
      maxBatch: number
    ): number[] => {
      const batch: number[] = [];
      const added = new Set<number>();
      const tryPush = (frameIdx: number) => {
        if (
          batch.length < maxBatch &&
          frameIdx >= 0 &&
          frameIdx < effectiveCount &&
          !rt.frames[frameIdx] &&
          !added.has(frameIdx)
        ) {
          added.add(frameIdx);
          batch.push(frameIdx);
        }
      };

      // 1. Live cursor neighborhood around current localProgress (immediate adjacent i0/i1 frames under finger)
      const storyNow = computeContinuousStoryFrame(
        animRef.current.currentProgress,
        MEDIA_CHAPTERS.length
      );
      const liveLocal = storyNow.chapters[idx]?.localProgress ?? 0;
      const curIdx = progressToFrameIndex(liveLocal, effectiveCount);
      tryPush(curIdx);
      for (let d = 1; d <= 6 && batch.length < maxBatch; d++) {
        tryPush(curIdx + d);
        tryPush(curIdx - d);
      }

      // 2. Seam endpoints: last ~6 frames of N and first ~6 frames of N+1 stay dense before crossing
      const seamSpan = Math.min(6, effectiveCount);
      for (let s = 0; s < seamSpan && batch.length < maxBatch; s++) {
        tryPush(effectiveCount - 1 - s);
        tryPush(s);
      }

      // 3. Remaining frames from progressive decode order
      for (let j = 0; j < decodeOrder.length && batch.length < maxBatch; j++) {
        tryPush(decodeOrder[j]);
      }

      return batch;
    };

    const loadChapterFrames = async (idx: number, phase: 'keyframes' | 'full') => {
      const chapter = MEDIA_CHAPTERS[idx];
      const rt = runtimesRef.current[idx];
      const manifest = rt?.manifest;
      if (!rt || !manifest || manifest.frameCount <= 0 || rt.loadedAll) return;
      if (phase === 'keyframes' && rt.keyframesLoaded) return;

      const sourceCount = rt.sourceFrameCount > 0 ? rt.sourceFrameCount : manifest.frameCount;
      const effectiveCount = resolveEffectiveFrameCount(sourceCount, chapter?.targetFrames);
      if (effectiveCount <= 0) return;

      const myToken = rt.loadToken;
      const isStale = () => unmounted || rt.loadToken !== myToken;

      rt.sourceFrameCount = sourceCount;
      rt.frameCount = effectiveCount;
      if (rt.frames.length !== effectiveCount) {
        rt.frames = new Array<FrameSource | null>(effectiveCount).fill(null);
      }

      const currentBudget = budgetRef.current;
      const isMobile = currentBudget.isMobileViewport;
      const rawBasePath =
        isMobile && manifest.mobileFramesPath ? manifest.mobileFramesPath : manifest.framesPath;
      const basePath = resolveMediaAssetUrl(rawBasePath, MEDIA_BASE_URL);
      const getFrameUrl = (logicalIdx: number) =>
        formatFrameUrl(basePath, mapLogicalToSourceFrameIndex(logicalIdx, effectiveCount, sourceCount));

      const maxDecodeH = currentBudget.maxDecodeHeight;

      if (reducedMotion) {
        const finalIdx = effectiveCount - 1;
        if (!rt.frames[finalIdx]) {
          const finalFrame = await decodeBitmap(getFrameUrl(finalIdx), maxDecodeH);
          if (isStale()) {
            releaseFrameSource(finalFrame);
            return;
          }
          if (finalFrame) {
            rt.frames[finalIdx] = finalFrame;
            rt.decodeRevision += 1;
            rt.keyframesLoaded = true;
            rt.loadedAll = true;
            animRef.current.needsDraw = true;
            animRef.current.forceCanvasDraw = true;
            wakeLoopRef.current();
          }
        }
        return;
      }

      const decodeOrder = buildProgressiveFrameOrder(
        effectiveCount,
        currentBudget.frameStride,
        currentBudget.keyframeStride
      );

      // Immediate Frame 0 decode so opening scrub frame is ready before batch fill
      if (decodeOrder.length > 0 && !rt.frames[decodeOrder[0]]) {
        const firstIdx = decodeOrder[0];
        const first = await decodeBitmap(getFrameUrl(firstIdx), maxDecodeH);
        if (isStale()) {
          releaseFrameSource(first);
          return;
        }
        if (first) {
          rt.frames[firstIdx] = first;
          rt.decodeRevision += 1;
          animRef.current.needsDraw = true;
          animRef.current.forceCanvasDraw = true;
          wakeLoopRef.current();
        }
      }

      const pass1KeyframeCount =
        Math.ceil(effectiveCount / Math.max(1, currentBudget.keyframeStride)) + 2;
      const batchSize = currentBudget.decodeBatchSize;

      if (phase === 'keyframes') {
        const targetLen = Math.min(decodeOrder.length, pass1KeyframeCount);
        for (let offset = 1; offset < targetLen; offset += batchSize) {
          if (isStale()) return;
          const batchIndices: number[] = [];
          for (let j = offset; j < Math.min(offset + batchSize, targetLen); j++) {
            const frameIdx = decodeOrder[j];
            if (!rt.frames[frameIdx]) batchIndices.push(frameIdx);
          }
          if (batchIndices.length === 0) continue;

          const bitmaps = await Promise.all(
            batchIndices.map((frameIdx) => decodeBitmap(getFrameUrl(frameIdx), maxDecodeH))
          );

          if (isStale()) {
            bitmaps.forEach(releaseFrameSource);
            return;
          }

          bitmaps.forEach((bmp, k) => {
            if (bmp) rt.frames[batchIndices[k]] = bmp;
          });
          rt.decodeRevision += 1;
          animRef.current.needsDraw = true;
          animRef.current.forceCanvasDraw = true;
          wakeLoopRef.current();

          if (getScrollInputState().isTouchDragging) {
            await yieldForTouchResponsiveness(16);
          }
        }
        if (!isStale()) {
          rt.keyframesLoaded = true;
        }
        return;
      }

      // Pass-2 full fill: stays active gently during touch drag (1 frame/batch + 16ms yield)
      // prioritizing live cursor neighborhood & seam endpoints; yields cleanly if a new neighbor needs Pass-1.
      while (!isStale()) {
        let offscreenWaits = 0;
        while (!isStale() && !isVisibleRef.current && offscreenWaits < 40) {
          await yieldForTouchResponsiveness(90);
          offscreenWaits += 1;
        }
        if (isStale()) return;

        // If activeIndex shifted and a newly adjacent chapter still lacks Pass-1 keyframes, yield to pump()
        const livePriority = getPriorityIndices(activeIndexRef.current, currentBudget.retentionRadius);
        const needsUrgentKeyframes = livePriority.some((pIdx) => {
          const pRt = runtimesRef.current[pIdx];
          return pRt && pRt.manifest && pRt.manifest.frameCount > 0 && !pRt.keyframesLoaded && !pRt.loadedAll;
        });
        if (needsUrgentKeyframes) {
          repumpRequested = true;
          return;
        }

        const isDraggingNow = getScrollInputState().isTouchDragging;
        const stepBatch = isDraggingNow ? 1 : batchSize;
        const batchIndices = pickPass2Batch(idx, rt, decodeOrder, effectiveCount, stepBatch);
        if (batchIndices.length === 0) {
          rt.loadedAll = true;
          return;
        }

        const bitmaps = await Promise.all(
          batchIndices.map((frameIdx) => decodeBitmap(getFrameUrl(frameIdx), maxDecodeH))
        );

        if (isStale()) {
          bitmaps.forEach(releaseFrameSource);
          return;
        }

        let decodedAny = false;
        bitmaps.forEach((bmp, k) => {
          if (bmp) {
            rt.frames[batchIndices[k]] = bmp;
            decodedAny = true;
          }
        });
        if (decodedAny) {
          rt.decodeRevision += 1;
          animRef.current.needsDraw = true;
          animRef.current.forceCanvasDraw = true;
          wakeLoopRef.current();
        } else {
          // Avoid infinite loop if a frame fetch fails permanently
          break;
        }

        if (isDraggingNow) {
          await yieldForTouchResponsiveness(16);
        } else if (currentBudget.tier === 'lite') {
          await yieldForIdleDecode(48);
        } else if (currentBudget.isMobileViewport) {
          await yieldForIdleDecode(28);
        } else {
          await yieldForIdleDecode(16);
        }
      }
    };

    const pump = async () => {
      if (pumping || unmounted) {
        repumpRequested = true;
        return;
      }
      pumping = true;
      try {
        do {
          repumpRequested = false;
          const currentBudget = budgetRef.current;
          const priorityIndices = getPriorityIndices(
            activeIndexRef.current,
            currentBudget.retentionRadius
          );
          for (let k = 0; k < priorityIndices.length; k++) {
            if (unmounted) return;
            await loadChapterFrames(priorityIndices[k], 'keyframes');
          }
          for (let k = 0; k < priorityIndices.length; k++) {
            if (unmounted) return;
            await loadChapterFrames(priorityIndices[k], 'full');
            if (repumpRequested) break;
          }
        } while (repumpRequested && !unmounted);
      } finally {
        pumping = false;
      }
    };

    wakePreloaderRef.current = () => {
      void pump();
    };
    void pump();

    return () => {
      unmounted = true;
      wakePreloaderRef.current = () => {};
    };
  }, [
    manifestsVersion,
    reducedMotion,
    budget.frameStride,
    budget.isMobileViewport,
    budget.retentionRadius,
    budget.tier,
  ]);

  // 3. Zero-latency direct native scroll tracking (zero GSAP ScrollTrigger overhead or double-rAF desync):
  //    Caches track geometry once & on genuine orientation/width resizes (ignoring mobile URL-bar jitter),
  //    then maps window.scrollY directly into [0..1] story and rising-curtain progress on passive scroll.
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    const measureTrack = () => {
      const stageH = stageRef.current?.offsetHeight || window.innerHeight || 1;
      const trackTop = Math.round(track.getBoundingClientRect().top + window.scrollY);
      const storyDistance = Math.max(1, track.offsetHeight - stageH * 2);
      const curtainDistance = Math.max(1, stageH);
      trackMetricsRef.current = { trackTop, storyDistance, curtainDistance };
    };

    const syncFromScroll = (snapImmediate = false) => {
      const { trackTop, storyDistance, curtainDistance } = trackMetricsRef.current;
      const { storyProgress, curtainProgress } = computeDirectShowcaseProgress(
        window.scrollY,
        trackTop,
        storyDistance,
        curtainDistance
      );
      const a = animRef.current;
      a.targetProgress = storyProgress;
      a.targetCurtainProgress = curtainProgress;
      if (snapImmediate) {
        a.currentProgress = storyProgress;
        a.currentCurtainProgress = curtainProgress;
      }
      a.needsDraw = true;
      wakeLoopRef.current();
    };

    measureTrack();
    syncFromScroll(true);

    let lastW = window.innerWidth;
    let lastH = window.innerHeight;
    let resizeTimer = 0;
    const onResize = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        const w = window.innerWidth;
        const h = window.innerHeight;
        // Ignore mobile URL-bar show/hide height jitter
        if (w === lastW && Math.abs(h - lastH) < 160) return;
        lastW = w;
        lastH = h;
        measureTrack();
        syncFromScroll(false);
      }, 150);
    };

    const onScroll = () => {
      const { trackTop, storyDistance, curtainDistance } = trackMetricsRef.current;
      const inActiveBand = window.scrollY <= trackTop + storyDistance + curtainDistance + 240;
      if (!inActiveBand) {
        if (!isVisibleRef.current) return;
      } else if (!isVisibleRef.current) {
        // Wake showcase synchronously when scrolling back up from editorial (zero IntersectionObserver lag/pop)
        isVisibleRef.current = true;
        animRef.current.forceCanvasDraw = true;
      }
      syncFromScroll(false);
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });

    return () => {
      window.clearTimeout(resizeTimer);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  // 4. Pause compositor when off-screen or browser tab is hidden
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    const handleVisibility = () => {
      if (!document.hidden && isVisibleRef.current) {
        animRef.current.needsDraw = true;
        animRef.current.forceCanvasDraw = true;
        wakeLoopRef.current();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      io = new IntersectionObserver(
        ([entry]) => {
          isVisibleRef.current = entry.isIntersecting;
          if (entry.isIntersecting) {
            animRef.current.needsDraw = true;
            animRef.current.forceCanvasDraw = true;
            wakeLoopRef.current();
          }
        },
        { rootMargin: '240px 0px 240px 0px' }
      );
      io.observe(track);
    }

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      io?.disconnect();
    };
  }, []);

  // 5. Single demand-driven 120Hz requestAnimationFrame compositor with 4 geometric transitions
  useEffect(() => {
    const stageEl = stageRef.current;
    const canvas = canvasRef.current;
    if (!stageEl || !canvas) return;
    // Standard double-buffered opaque 2D canvas (avoids desynchronized front-buffer tearing/flash on mobile)
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const a = animRef.current;
    const watchdog = new FrameBudgetWatchdog(28, 8);
    const desktopWatchdog = new FrameBudgetWatchdog(32, 10);
    // Measure real CPU renderFrame() duration (immune to normal 60Hz 16.67ms vsync cadence);
    // trips only if main-thread canvas draw genuinely averages > 12ms over 12 frames (ignoring > 120ms pauses).
    const mobileBlendGuard = new MovingAverageFrameGuard(12, 0.2, 12);
    let pendingDprDowngrade = false;
    let lastFrameInTransition = false;
    const glCanvas = glCanvasRef.current;
    let casDowngraded = false;
    let enhancer: WebGLHeroEnhancer | null = null;
    let casActive = false;

    let ensure2dFrameReady: (() => void) | null = null;
    const syncPresentationLayer = (useGl: boolean, glReady = false) => {
      if (!useGl && casActive && ensure2dFrameReady) {
        ensure2dFrameReady();
      }
      casActive = useGl;
      if (glCanvas) {
        glCanvas.style.opacity = useGl && glReady ? '1' : '0';
        if (!useGl) {
          glCanvas.width = 1;
          glCanvas.height = 1;
        }
      }
      const nextMode = useGl ? 'webgl-cas' : '2d-native';
      setEnhancerMode((prev) => (prev === nextMode ? prev : nextMode));
    };

    if (glCanvas && budgetRef.current.enableHeroEnhancer) {
      enhancer = createWebGLHeroEnhancer(glCanvas, () => {
        casDowngraded = true;
        syncPresentationLayer(false);
      });
      syncPresentationLayer(Boolean(enhancer), false);
    } else {
      syncPresentationLayer(false);
    }

    const perfEnabled =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('perf') === '1';
    let perfHeroSum = 0;
    let perfHeroCount = 0;
    let perfHeroMax = 0;
    let perfTransSum = 0;
    let perfTransCount = 0;
    let perfTransMax = 0;
    let perfLastLogAt = 0;

    let logicalW = 1;
    let logicalH = 1;
    let dpr = 1;
    let dynamicDprCeiling = Math.min(budgetRef.current.dprCap, 2);
    let dynamicSmoothing: ImageSmoothingQuality = budgetRef.current.smoothingQuality;
    let dynamicBlend = budgetRef.current.enableFrameBlend && !reducedMotion;
    let cachedDesktopLeftScrim: CanvasGradient | null = null;
    let cachedTransLeftScrim: CanvasGradient | null = null;
    let cachedTransRightScrim: CanvasGradient | null = null;
    let cachedDesktopScrimW = 0;

    // Resize-cached cover & mobile portrait base geometry (zero per-frame string keys on mobile)
    const baseCoverRectCache = new Map<string, CoverDrawRect>();
    interface MobileBaseRectEntry {
      srcW: number;
      srcH: number;
      rect: CoverDrawRect;
    }
    interface MobileFeatherEntry {
      y: number;
      h: number;
      topFeather: number;
      botFeather: number;
      botStart: number;
      topGrad: CanvasGradient;
      botGrad: CanvasGradient;
    }
    const mobileBaseRectByChapter: Partial<Record<MediaChapterId, MobileBaseRectEntry>> = {};
    const mobileFeatherByChapter: Partial<Record<MediaChapterId, MobileFeatherEntry>> = {};

    // Reusable frame-pick buffers (zero per-frame object allocation in rAF)
    const fromPickBuf: PickedFrames = { source: null, frameIdx: -1, blendSource: null, blendIdx: -1, blendT: 0 };
    const toPickBuf: PickedFrames = { source: null, frameIdx: -1, blendSource: null, blendIdx: -1, blendT: 0 };
    const singlePickBuf: PickedFrames = { source: null, frameIdx: -1, blendSource: null, blendIdx: -1, blendT: 0 };

    // Numeric dirty-signature cache for mobile (eliminates per-frame string concatenation)
    let mobSigValid = false;
    let mobSigIsTrans = false;
    let mobSigFromIdx = -1;
    let mobSigToIdx = -1;
    let mobSigTransStep = -1;
    let mobSigFromFrame = -1;
    let mobSigFromBlend = -1;
    let mobSigFromRev = -1;
    let mobSigToFrame = -1;
    let mobSigToBlend = -1;
    let mobSigToRev = -1;
    let mobSigCurtainStep = -1;
    let mobSigCasasStep = -1;
    let lastGlowFromAlphaQ = -1;
    let lastGlowToAlphaQ = -1;

    // Cached desktop non-composite 4-edge feather gradients (eliminates 480 CanvasGradient allocs/s at 120Hz)
    let cachedDesktopEdgeKey = '';
    let cachedDesktopLeftFade: CanvasGradient | null = null;
    let cachedDesktopRightFade: CanvasGradient | null = null;
    let cachedDesktopTopFade: CanvasGradient | null = null;
    let cachedDesktopBotFade: CanvasGradient | null = null;

    let cachedCarMaskBottom = -1;
    let cachedCarMaskLogicalH = -1;
    let cachedMobileCarTopMask: CanvasGradient | null = null;

    const syncSize = (force = false) => {
      const rect = stageEl.getBoundingClientRect();
      const nextW = Math.max(1, Math.round(rect.width));
      const nextH = Math.max(1, Math.round(rect.height));
      const isMobViewport = nextW < 1024;
      // Mobile Native Touch Mode caps canvas DPR at 1.15 (closely matching 540x960 WebP frames,
      // cutting GPU fillrate by ~55% vs 1.5x+); desktop preserves up to 2x within ~3200x1800 budget.
      const pixelBudgetDpr = Math.max(1, Math.min(3200 / nextW, 1800 / nextH));
      const viewportDprCap = isMobViewport ? 1.15 : 2;
      const nextDpr = Math.min(
        window.devicePixelRatio || 1,
        dynamicDprCeiling,
        viewportDprCap,
        pixelBudgetDpr
      );
      // Skip sub-2px mobile address-bar jitter to avoid expensive GPU backing-store reallocations
      if (
        !force &&
        Math.abs(nextW - logicalW) < 2 &&
        Math.abs(nextH - logicalH) < 2 &&
        Math.abs(nextDpr - dpr) < 0.02
      ) {
        return;
      }
      logicalW = nextW;
      logicalH = nextH;
      dpr = nextDpr;
      canvas.width = Math.round(logicalW * dpr);
      canvas.height = Math.round(logicalH * dpr);
      // Paint opaque #0D0E10 studio base immediately after canvas allocation (alpha: false)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#0D0E10';
      ctx.fillRect(0, 0, logicalW, logicalH);

      cachedDesktopLeftScrim = null;
      cachedTransLeftScrim = null;
      cachedTransRightScrim = null;
      cachedDesktopScrimW = 0;
      cachedDesktopEdgeKey = '';
      baseCoverRectCache.clear();
      for (const key of Object.keys(mobileBaseRectByChapter) as MediaChapterId[]) {
        delete mobileBaseRectByChapter[key];
      }
      for (const key of Object.keys(mobileFeatherByChapter) as MediaChapterId[]) {
        delete mobileFeatherByChapter[key];
      }
      cachedCarMaskBottom = -1;
      cachedCarMaskLogicalH = -1;
      cachedMobileCarTopMask = null;
      mobSigValid = false;

      a.needsDraw = true;
      a.forceCanvasDraw = true;
      wakeLoopRef.current();
    };

    syncSize(true);
    const ro = new ResizeObserver(() => syncSize(false));
    ro.observe(stageEl);

    const handlePointerMove = (e: PointerEvent) => {
      if (reducedMotion || e.pointerType !== 'mouse' || logicalW < 1024) return;
      a.mouseX = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
      a.mouseY = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
      a.needsDraw = true;
      wakeLoopRef.current();
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });

    // Single reusable offscreen scratch canvas for desktop transitions only (unused on mobile Native Touch Mode)
    const scratchCanvas = document.createElement('canvas');
    const scratchCtx = scratchCanvas.getContext('2d');
    let scratchMaskW = 0;
    let scratchMaskH = 0;
    let cachedScratchHMask: CanvasGradient | null = null;
    let cachedScratchVMaskStd: CanvasGradient | null = null;
    let cachedScratchVMaskCar: CanvasGradient | null = null;
    let cachedScratchVMaskImoveis: CanvasGradient | null = null;

    const drawMobileCarTopMask = (
      targetCtx: CanvasRenderingContext2D,
      drawY: number,
      drawH: number
    ) => {
      const maskBottom = Math.max(Math.round(logicalH * 0.24), Math.round(drawY + drawH * 0.26));
      if (
        maskBottom !== cachedCarMaskBottom ||
        logicalH !== cachedCarMaskLogicalH ||
        !cachedMobileCarTopMask
      ) {
        cachedCarMaskBottom = maskBottom;
        cachedCarMaskLogicalH = logicalH;
        cachedMobileCarTopMask = targetCtx.createLinearGradient(0, 0, 0, maskBottom);
        cachedMobileCarTopMask.addColorStop(0, '#0D0E10');
        cachedMobileCarTopMask.addColorStop(0.62, 'rgba(13, 14, 16, 0.88)');
        cachedMobileCarTopMask.addColorStop(1, 'rgba(13, 14, 16, 0)');
      }
      targetCtx.fillStyle = cachedMobileCarTopMask;
      targetCtx.fillRect(0, 0, logicalW, cachedCarMaskBottom);
    };

    const ensureScratchMasks = (sw: number, sh: number) => {
      if (!scratchCtx) return;
      if (scratchCanvas.width !== sw || scratchCanvas.height !== sh) {
        scratchCanvas.width = sw;
        scratchCanvas.height = sh;
        scratchMaskW = sw;
        scratchMaskH = sh;

        // Exact pixel-for-pixel stop parity with settled edge feathers (zero boundary pop at trans start/end)
        cachedScratchHMask = scratchCtx.createLinearGradient(0, 0, sw, 0);
        cachedScratchHMask.addColorStop(0, 'rgba(0,0,0,0)');
        cachedScratchHMask.addColorStop(0.24, 'rgba(0,0,0,1)');
        cachedScratchHMask.addColorStop(0.76, 'rgba(0,0,0,1)');
        cachedScratchHMask.addColorStop(1, 'rgba(0,0,0,0)');

        cachedScratchVMaskStd = scratchCtx.createLinearGradient(0, 0, 0, sh);
        cachedScratchVMaskStd.addColorStop(0, 'rgba(0,0,0,0)');
        cachedScratchVMaskStd.addColorStop(0.16, 'rgba(0,0,0,1)');
        cachedScratchVMaskStd.addColorStop(0.84, 'rgba(0,0,0,1)');
        cachedScratchVMaskStd.addColorStop(1, 'rgba(0,0,0,0)');

        cachedScratchVMaskCar = scratchCtx.createLinearGradient(0, 0, 0, sh);
        cachedScratchVMaskCar.addColorStop(0, 'rgba(0,0,0,0)');
        cachedScratchVMaskCar.addColorStop(0.24, 'rgba(0,0,0,1)');
        cachedScratchVMaskCar.addColorStop(0.84, 'rgba(0,0,0,1)');
        cachedScratchVMaskCar.addColorStop(1, 'rgba(0,0,0,0)');

        cachedScratchVMaskImoveis = scratchCtx.createLinearGradient(0, 0, 0, sh);
        cachedScratchVMaskImoveis.addColorStop(0, 'rgba(0,0,0,0)');
        cachedScratchVMaskImoveis.addColorStop(0.16, 'rgba(0,0,0,1)');
        cachedScratchVMaskImoveis.addColorStop(0.76, 'rgba(0,0,0,1)');
        cachedScratchVMaskImoveis.addColorStop(1, 'rgba(0,0,0,0)');
      } else {
        scratchCtx.clearRect(0, 0, sw, sh);
      }
    };

    const drawSourceOnContext = (
      targetCtx: CanvasRenderingContext2D,
      chapterId: MediaChapterId,
      source: FrameSource,
      localProgress: number,
      extraScale: number,
      hasFrames: boolean,
      extraOffsetX = 0,
      extraOffsetY = 0,
      isCompositePass = false,
      extraRotateRad = 0,
      blendSource: FrameSource | null = null,
      blendT = 0
    ) => {
      const [srcW, srcH] = getSourceDims(source);
      const srcRatio = srcW / Math.max(1, srcH);
      const isDesktop = logicalW >= 1024;
      const isPortraitMediaOnDesktop = isDesktop && srcRatio < 0.85;
      const casasMotion =
        chapterId === 'imoveis'
          ? computeCasasParallaxZoom(localProgress, logicalH, reducedMotion)
          : null;

      targetCtx.imageSmoothingEnabled = true;
      targetCtx.imageSmoothingQuality = isDesktop && casasMotion ? 'high' : dynamicSmoothing;

      if (isPortraitMediaOnDesktop) {
        const casasScale = casasMotion ? casasMotion.scale : 1;
        const casasParallaxY = casasMotion ? casasMotion.parallaxY : 0;
        const drawH = logicalH * 0.94 * (reducedMotion ? 1 : extraScale) * casasScale;
        const drawW = drawH * srcRatio;
        const px = (reducedMotion ? 0 : -a.smoothMouseX * 8) + extraOffsetX;
        const py = (reducedMotion ? 0 : -a.smoothMouseY * 6) + extraOffsetY;
        const desktopLiftY =
          chapterId === 'smartphones' || chapterId === 'imoveis'
            ? -Math.round(logicalH * 0.055)
            : 0;
        const centerX = logicalW * 0.67 + px;
        const centerY = logicalH * 0.5 + desktopLiftY + casasParallaxY + py;
        const drawX = centerX - drawW * 0.5;
        const drawY = centerY - drawH * 0.5;

        if (isCompositePass && scratchCtx) {
          // Fixed-resolution offscreen buffer matching source dims: ZERO GPU backing-store reallocations!
          const sw = Math.max(2, srcW);
          const sh = Math.max(2, srcH);
          ensureScratchMasks(sw, sh);

          scratchCtx.save();
          scratchCtx.globalCompositeOperation = 'source-over';
          scratchCtx.imageSmoothingEnabled = true;
          scratchCtx.imageSmoothingQuality = dynamicSmoothing;
          blitBlended(scratchCtx, source, blendSource, blendT, 0, 0, sw, sh);

          scratchCtx.globalCompositeOperation = 'destination-in';
          if (cachedScratchHMask && scratchMaskW === sw && scratchMaskH === sh) {
            scratchCtx.fillStyle = cachedScratchHMask;
            scratchCtx.fillRect(0, 0, sw, sh);
          }
          const vMask =
            chapterId === 'viaturas'
              ? cachedScratchVMaskCar
              : chapterId === 'imoveis'
                ? cachedScratchVMaskImoveis
                : cachedScratchVMaskStd;
          if (vMask) {
            scratchCtx.fillStyle = vMask;
            scratchCtx.fillRect(0, 0, sw, sh);
          }
          scratchCtx.restore();

          targetCtx.save();
          if (extraRotateRad !== 0) {
            targetCtx.translate(centerX, centerY);
            targetCtx.rotate(extraRotateRad);
            targetCtx.drawImage(scratchCanvas, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
          } else {
            targetCtx.drawImage(scratchCanvas, drawX, drawY, drawW, drawH);
          }
          targetCtx.restore();
        } else {
          targetCtx.save();
          if (extraRotateRad !== 0) {
            targetCtx.translate(centerX, centerY);
            targetCtx.rotate(extraRotateRad);
            blitBlended(targetCtx, source, blendSource, blendT, -drawW * 0.5, -drawH * 0.5, drawW, drawH);
          } else {
            blitBlended(targetCtx, source, blendSource, blendT, drawX, drawY, drawW, drawH);
          }
          targetCtx.restore();

          if (!isCompositePass) {
            const featherX = Math.max(64, drawW * 0.24);
            const rightStart = drawX + drawW - featherX;
            const topFeatherRatio = chapterId === 'viaturas' ? 0.24 : 0.16;
            const featherYTop = Math.max(64, drawH * topFeatherRatio);
            const botFeatherRatio = chapterId === 'imoveis' ? 0.24 : 0.16;
            const featherYBot = Math.max(60, drawH * botFeatherRatio);
            const botStart = drawY + drawH - featherYBot;

            const edgeKey = `${chapterId}:${Math.round(drawX)}:${Math.round(drawY)}:${Math.round(drawW)}:${Math.round(drawH)}`;
            if (edgeKey !== cachedDesktopEdgeKey) {
              cachedDesktopEdgeKey = edgeKey;
              cachedDesktopLeftFade = targetCtx.createLinearGradient(drawX - 6, 0, drawX + featherX, 0);
              cachedDesktopLeftFade.addColorStop(0, '#0D0E10');
              cachedDesktopLeftFade.addColorStop(1, 'rgba(13, 14, 16, 0)');

              cachedDesktopRightFade = targetCtx.createLinearGradient(rightStart, 0, drawX + drawW + 6, 0);
              cachedDesktopRightFade.addColorStop(0, 'rgba(13, 14, 16, 0)');
              cachedDesktopRightFade.addColorStop(1, '#0D0E10');

              cachedDesktopTopFade = targetCtx.createLinearGradient(0, drawY - 6, 0, drawY + featherYTop);
              cachedDesktopTopFade.addColorStop(0, '#0D0E10');
              cachedDesktopTopFade.addColorStop(1, 'rgba(13, 14, 16, 0)');

              cachedDesktopBotFade = targetCtx.createLinearGradient(0, botStart, 0, drawY + drawH + 6);
              cachedDesktopBotFade.addColorStop(0, 'rgba(13, 14, 16, 0)');
              cachedDesktopBotFade.addColorStop(1, '#0D0E10');
            }

            if (cachedDesktopLeftFade) {
              targetCtx.fillStyle = cachedDesktopLeftFade;
              targetCtx.fillRect(drawX - 6, drawY - 6, featherX + 6, drawH + 12);
            }
            if (cachedDesktopRightFade) {
              targetCtx.fillStyle = cachedDesktopRightFade;
              targetCtx.fillRect(rightStart, drawY - 6, featherX + 6, drawH + 12);
            }
            if (cachedDesktopTopFade) {
              targetCtx.fillStyle = cachedDesktopTopFade;
              targetCtx.fillRect(drawX - 6, drawY - 6, drawW + 12, featherYTop + 6);
            }
            if (cachedDesktopBotFade) {
              targetCtx.fillStyle = cachedDesktopBotFade;
              targetCtx.fillRect(drawX - 6, botStart, drawW + 12, featherYBot + 6);
            }
          }
        }
      } else if (!isDesktop && srcRatio < 0.85) {
        // Native Mobile Touch Mode: direct opaque source-over draw on main canvas with integer coords.
        // Zero scratchCanvas, zero destination-in, zero rotation/lateral offsetX, zero per-frame gradient/string allocs.
        const casasScale = casasMotion ? casasMotion.scale : 1;
        const casasParallaxY = casasMotion ? casasMotion.parallaxY : 0;
        let baseEntry = mobileBaseRectByChapter[chapterId];
        if (!baseEntry || baseEntry.srcW !== srcW || baseEntry.srcH !== srcH) {
          const framing = MOBILE_PORTRAIT_FRAMING[chapterId];
          baseEntry = {
            srcW,
            srcH,
            rect: computeMobilePortraitDrawRect(srcW, srcH, logicalW, logicalH, {
              scale: 1,
              verticalBias: framing.verticalBias,
              liftRatio: framing.liftRatio,
            }),
          };
          mobileBaseRectByChapter[chapterId] = baseEntry;
        }
        const baseRect = baseEntry.rect;
        const safeScale = (reducedMotion ? 1 : Math.max(0.84, extraScale)) * casasScale;
        const drawW = Math.round(baseRect.dw * safeScale);
        const drawH = Math.round(baseRect.dh * safeScale);
        const drawX = Math.round(baseRect.dx - (drawW - baseRect.dw) * 0.5);
        const drawY = Math.round(baseRect.dy - (drawH - baseRect.dh) * 0.5 + casasParallaxY + extraOffsetY);

        blitBlended(targetCtx, source, blendSource, blendT, drawX, drawY, drawW, drawH);

        // Per-chapter cached top/bottom studio feathers (recomputed only if drawY/drawH changes)
        let feather = mobileFeatherByChapter[chapterId];
        if (!feather || feather.y !== drawY || feather.h !== drawH) {
          const topFeather = Math.round(Math.max(48, drawH * (chapterId === 'viaturas' ? 0.2 : 0.12)));
          const botFeather = Math.round(Math.max(58, drawH * 0.14));
          const botStart = drawY + drawH - botFeather;
          const topGrad = targetCtx.createLinearGradient(0, drawY - 4, 0, drawY + topFeather);
          topGrad.addColorStop(0, '#0D0E10');
          topGrad.addColorStop(1, 'rgba(13, 14, 16, 0)');
          const botGrad = targetCtx.createLinearGradient(0, botStart, 0, drawY + drawH + 4);
          botGrad.addColorStop(0, 'rgba(13, 14, 16, 0)');
          botGrad.addColorStop(1, '#0D0E10');
          feather = { y: drawY, h: drawH, topFeather, botFeather, botStart, topGrad, botGrad };
          mobileFeatherByChapter[chapterId] = feather;
        }

        targetCtx.fillStyle = feather.topGrad;
        targetCtx.fillRect(drawX - 4, drawY - 4, drawW + 8, feather.topFeather + 4);
        targetCtx.fillStyle = feather.botGrad;
        targetCtx.fillRect(drawX - 4, feather.botStart, drawW + 8, feather.botFeather + 4);

        // Consistent top contrast mask for 02 Viaturas (scaled by targetCtx.globalAlpha during crossfade -> 1 settled)
        if (chapterId === 'viaturas') {
          drawMobileCarTopMask(targetCtx, drawY, drawH);
        }
      } else {
        const dollyZoom = hasFrames ? 1.0 : 1.02 + localProgress * 0.05;
        const casasScale = casasMotion ? casasMotion.scale : 1;
        const casasParallaxY = casasMotion ? casasMotion.parallaxY : 0;
        const safeScale = (reducedMotion ? 1.0 : Math.max(0.84, extraScale)) * casasScale;
        const coverKey = `${srcW}x${srcH}`;
        let unitCover = baseCoverRectCache.get(coverKey);
        if (!unitCover) {
          unitCover = computeCoverDrawRect(srcW, srcH, logicalW, logicalH, 1, 0, 0);
          baseCoverRectCache.set(coverKey, unitCover);
        }
        const zoomFactor = (reducedMotion ? 1.0 : isDesktop ? dollyZoom : 1.0) * safeScale;
        const scaledW = unitCover.dw * zoomFactor;
        const scaledH = unitCover.dh * zoomFactor;
        const panX = reducedMotion || !isDesktop ? 0 : -a.smoothMouseX * 0.12;
        const panY =
          reducedMotion || !isDesktop
            ? 0
            : (hasFrames ? 0 : (localProgress - 0.5) * 0.2) - a.smoothMouseY * 0.08;
        const centeredX = (logicalW - scaledW) * 0.5 - panX * Math.max(0, scaledW - logicalW) * 0.5;
        const centeredY = (logicalH - scaledH) * 0.5 - panY * Math.max(0, scaledH - logicalH) * 0.5;

        let mobileLiftY = 0;
        if (!isDesktop && chapterId === 'smartphones') {
          // Lift smartphone higher on mobile (like TVs) so copy and CTA never cover the phone
          mobileLiftY = -Math.round(logicalH * 0.115);
        } else if (!isDesktop && chapterId === 'gaming') {
          mobileLiftY = -Math.round(logicalH * 0.075);
        } else if (!isDesktop && chapterId === 'casa-tech') {
          // Lift TV + laptop higher on mobile so title/subtitle clear the full keyboard cleanly
          mobileLiftY = -Math.round(logicalH * 0.165);
        } else if (!isDesktop && chapterId === 'imoveis') {
          mobileLiftY = -Math.round(logicalH * 0.105);
        }

        const drawX = centeredX + extraOffsetX;
        const drawY = centeredY + mobileLiftY + casasParallaxY + extraOffsetY;
        if (extraRotateRad !== 0) {
          targetCtx.save();
          const cx = drawX + scaledW * 0.5;
          const cy = drawY + scaledH * 0.5;
          targetCtx.translate(cx, cy);
          targetCtx.rotate(extraRotateRad);
          blitBlended(targetCtx, source, blendSource, blendT, -scaledW * 0.5, -scaledH * 0.5, scaledW, scaledH);
          targetCtx.restore();
        } else {
          blitBlended(targetCtx, source, blendSource, blendT, drawX, drawY, scaledW, scaledH);
        }

        // Feather any exposed edge seamlessly into #0D0E10 whenever optical depth-scale < 1 or camera glides
        const edgeMarginX = Math.max(44, scaledW * 0.16);
        const edgeMarginY = Math.max(48, scaledH * 0.15);
        if (drawX > -2 || drawX + scaledW < logicalW + 2) {
          const leftF = targetCtx.createLinearGradient(drawX - 4, 0, drawX + edgeMarginX, 0);
          leftF.addColorStop(0, '#0D0E10');
          leftF.addColorStop(1, 'rgba(13, 14, 16, 0)');
          targetCtx.fillStyle = leftF;
          targetCtx.fillRect(drawX - 4, drawY - 4, edgeMarginX + 4, scaledH + 8);

          const rightF = targetCtx.createLinearGradient(
            drawX + scaledW - edgeMarginX,
            0,
            drawX + scaledW + 4,
            0
          );
          rightF.addColorStop(0, 'rgba(13, 14, 16, 0)');
          rightF.addColorStop(1, '#0D0E10');
          targetCtx.fillStyle = rightF;
          targetCtx.fillRect(drawX + scaledW - edgeMarginX, drawY - 4, edgeMarginX + 4, scaledH + 8);
        }

        if (drawY > -2 || drawY + scaledH < logicalH + 2 || mobileLiftY < 0) {
          const topF = targetCtx.createLinearGradient(0, drawY - 4, 0, drawY + edgeMarginY);
          topF.addColorStop(0, '#0D0E10');
          topF.addColorStop(1, 'rgba(13, 14, 16, 0)');
          targetCtx.fillStyle = topF;
          targetCtx.fillRect(drawX - 4, drawY - 4, scaledW + 8, edgeMarginY + 4);

          const botH =
            !isDesktop && (chapterId === 'casa-tech' || chapterId === 'smartphones')
              ? Math.max(56, Math.min(112, scaledH * 0.12))
              : Math.max(edgeMarginY, Math.abs(mobileLiftY) * 1.9);
          const edgeBottom = drawY + scaledH;
          const botF = targetCtx.createLinearGradient(0, edgeBottom - botH, 0, edgeBottom + 4);
          botF.addColorStop(0, 'rgba(13, 14, 16, 0)');
          botF.addColorStop(1, '#0D0E10');
          targetCtx.fillStyle = botF;
          targetCtx.fillRect(drawX - 4, edgeBottom - botH, scaledW + 8, botH + 8);
        }

        if (!isDesktop && chapterId === 'viaturas') {
          const maskH = Math.round(logicalH * 0.22);
          const carTopMask = targetCtx.createLinearGradient(0, 0, 0, maskH);
          carTopMask.addColorStop(0, '#0D0E10');
          carTopMask.addColorStop(0.55, 'rgba(13, 14, 16, 0.78)');
          carTopMask.addColorStop(1, 'rgba(13, 14, 16, 0)');
          targetCtx.fillStyle = carTopMask;
          targetCtx.fillRect(0, 0, logicalW, maskH);
        }

        if (isDesktop) {
          if (!cachedDesktopLeftScrim || cachedDesktopScrimW !== logicalW) {
            cachedDesktopLeftScrim = targetCtx.createLinearGradient(0, 0, logicalW * 0.64, 0);
            cachedDesktopLeftScrim.addColorStop(0, 'rgba(13, 14, 16, 0.96)');
            cachedDesktopLeftScrim.addColorStop(0.55, 'rgba(13, 14, 16, 0.68)');
            cachedDesktopLeftScrim.addColorStop(1, 'rgba(13, 14, 16, 0)');
            cachedDesktopScrimW = logicalW;
          }
          targetCtx.fillStyle = cachedDesktopLeftScrim;
          targetCtx.fillRect(0, 0, logicalW * 0.66, logicalH);
        }
      }
    };

    const renderFrame = () => {
      const story = computeContinuousStoryFrame(a.currentProgress, MEDIA_CHAPTERS.length);
      const isDesktop = logicalW >= 1024;

      const stableActiveIndex = resolveHysteresisChapterIndex(
        a.currentProgress,
        a.lastReportedIndex,
        MEDIA_CHAPTERS.length
      );
      if (stableActiveIndex !== a.lastReportedIndex) {
        a.lastReportedIndex = stableActiveIndex;
        activeIndexRef.current = stableActiveIndex;
        setActiveIndex(stableActiveIndex);
        onActiveChangeRef.current(stableActiveIndex);
      }

      const activeChState = story.chapters[story.activeIndex];
      const liveLocalP = reducedMotion ? 1 : activeChState?.localProgress ?? 0;

      // Update live 1px chapter timeline bar & scoped ProgressRail element (never documentElement!)
      const clampedBar = Math.max(0.02, liveLocalP);
      if (liveProgressBarRef.current && Math.abs(clampedBar - a.lastProgressBar) >= 0.004) {
        a.lastProgressBar = clampedBar;
        liveProgressBarRef.current.style.transform = `scaleX(${clampedBar.toFixed(3)})`;
      }
      const railBar = Math.max(0.08, liveLocalP);
      if (Math.abs(railBar - a.lastProgressRailBar) >= 0.008) {
        a.lastProgressRailBar = railBar;
        if (!progressRailElRef.current) {
          progressRailElRef.current = document.querySelector<HTMLElement>('[data-testid="progress-rail"]');
        }
        progressRailElRef.current?.style.setProperty('--active-chapter-progress', railBar.toFixed(3));
      }

      // Build dirty-frame signature (tracks rounded frame indices, active geometric wipe, & parallax)
      const trans = !reducedMotion ? story.activeTransition : null;
      lastFrameInTransition = trans !== null;

      // Crossfade dual ambient glow layers directly inside rAF (zero hue snap, zero redundant style writes)
      const glowFromEl = ambientGlowFromRef.current;
      const glowToEl = ambientGlowToRef.current;
      if (glowFromEl && glowToEl) {
        if (trans) {
          const fromBg = AMBIENT_GLOWS[MEDIA_CHAPTERS[trans.fromIndex].ambientHue];
          const toBg = AMBIENT_GLOWS[MEDIA_CHAPTERS[trans.toIndex].ambientHue];
          if (a.lastGlowFromBg !== fromBg) {
            a.lastGlowFromBg = fromBg;
            glowFromEl.style.background = fromBg;
          }
          if (a.lastGlowToBg !== toBg) {
            a.lastGlowToBg = toBg;
            glowToEl.style.background = toBg;
          }
          const fromAlpha = isDesktop ? trans.outAlpha : 1 - trans.progress;
          const toAlpha = isDesktop ? trans.inAlpha : trans.progress;
          const fromQ = Math.round(fromAlpha * 1000);
          const toQ = Math.round(toAlpha * 1000);
          if (fromQ !== lastGlowFromAlphaQ) {
            lastGlowFromAlphaQ = fromQ;
            glowFromEl.style.opacity = (fromQ / 1000).toString();
          }
          if (toQ !== lastGlowToAlphaQ) {
            lastGlowToAlphaQ = toQ;
            glowToEl.style.opacity = (toQ / 1000).toString();
          }
        } else {
          const settledBg = AMBIENT_GLOWS[MEDIA_CHAPTERS[story.activeIndex].ambientHue];
          if (a.lastGlowFromBg !== settledBg) {
            a.lastGlowFromBg = settledBg;
            glowFromEl.style.background = settledBg;
          }
          if (lastGlowFromAlphaQ !== 1000) {
            lastGlowFromAlphaQ = 1000;
            glowFromEl.style.opacity = '1';
          }
          if (lastGlowToAlphaQ !== 0) {
            lastGlowToAlphaQ = 0;
            glowToEl.style.opacity = '0';
          }
        }
      }

      // Synchronize Casas exit choreography strictly with the rising white #F8F8F6 editorial sheet
      // (zero premature fadeout while #presenca is still below the viewport!)
      const cP = a.currentCurtainProgress;
      const isViewportMobile = !isDesktop;
      const curtainExit = computeShowcaseExitCurtainState(cP, reducedMotion, isViewportMobile);
      // Sub-frame crossfade active on both desktop & mobile (guarded by real CPU draw-time average on mobile)
      const allowBlendNow = dynamicBlend && !reducedMotion;

      let shouldDrawCanvas = a.forceCanvasDraw;

      if (isViewportMobile) {
        // Zero-allocation numeric dirty signature on mobile
        if (trans) {
          const fromRt = runtimesRef.current[trans.fromIndex];
          const toRt = runtimesRef.current[trans.toIndex];
          pickBlendedFrames(fromRt, story.chapters[trans.fromIndex].localProgress, allowBlendNow, fromPickBuf);
          pickBlendedFrames(toRt, story.chapters[trans.toIndex].localProgress, allowBlendNow, toPickBuf);
          const transStep = Math.round(trans.progress * 1000);
          const fromBlendQ = fromPickBuf.blendSource ? Math.round(fromPickBuf.blendT * FRAME_BLEND_STEPS) : -1;
          const toBlendQ = toPickBuf.blendSource ? Math.round(toPickBuf.blendT * FRAME_BLEND_STEPS) : -1;
          if (
            !mobSigValid ||
            !mobSigIsTrans ||
            mobSigFromIdx !== trans.fromIndex ||
            mobSigToIdx !== trans.toIndex ||
            mobSigTransStep !== transStep ||
            mobSigFromFrame !== fromPickBuf.frameIdx ||
            mobSigFromBlend !== fromBlendQ ||
            mobSigFromRev !== fromRt.decodeRevision ||
            mobSigToFrame !== toPickBuf.frameIdx ||
            mobSigToBlend !== toBlendQ ||
            mobSigToRev !== toRt.decodeRevision
          ) {
            shouldDrawCanvas = true;
            mobSigValid = true;
            mobSigIsTrans = true;
            mobSigFromIdx = trans.fromIndex;
            mobSigToIdx = trans.toIndex;
            mobSigTransStep = transStep;
            mobSigFromFrame = fromPickBuf.frameIdx;
            mobSigFromBlend = fromBlendQ;
            mobSigFromRev = fromRt.decodeRevision;
            mobSigToFrame = toPickBuf.frameIdx;
            mobSigToBlend = toBlendQ;
            mobSigToRev = toRt.decodeRevision;
            mobSigCurtainStep = -1;
            mobSigCasasStep = -1;
          }
        } else {
          const idx = story.activeIndex;
          const rt = runtimesRef.current[idx];
          pickBlendedFrames(rt, liveLocalP, allowBlendNow, singlePickBuf);
          const blendQ = singlePickBuf.blendSource ? Math.round(singlePickBuf.blendT * FRAME_BLEND_STEPS) : -1;
          const curtainStep = cP > 0.001 ? Math.round(cP * 160) : 0;
          const casasStep =
            MEDIA_CHAPTERS[idx]?.id === 'imoveis' && !reducedMotion ? Math.round(liveLocalP * 140) : 0;
          if (
            !mobSigValid ||
            mobSigIsTrans ||
            mobSigFromIdx !== idx ||
            mobSigFromFrame !== singlePickBuf.frameIdx ||
            mobSigFromBlend !== blendQ ||
            mobSigFromRev !== rt.decodeRevision ||
            mobSigCurtainStep !== curtainStep ||
            mobSigCasasStep !== casasStep
          ) {
            shouldDrawCanvas = true;
            mobSigValid = true;
            mobSigIsTrans = false;
            mobSigFromIdx = idx;
            mobSigToIdx = -1;
            mobSigTransStep = -1;
            mobSigFromFrame = singlePickBuf.frameIdx;
            mobSigFromBlend = blendQ;
            mobSigFromRev = rt.decodeRevision;
            mobSigCurtainStep = curtainStep;
            mobSigCasasStep = casasStep;
          }
        }
      } else {
        const parallaxSig = !reducedMotion
          ? `${Math.round(a.smoothMouseX * 40)},${Math.round(a.smoothMouseY * 40)}`
          : '0';
        let canvasSignature = '';
        if (trans) {
          const fromRt = runtimesRef.current[trans.fromIndex];
          const toRt = runtimesRef.current[trans.toIndex];
          pickBlendedFrames(fromRt, story.chapters[trans.fromIndex].localProgress, allowBlendNow, fromPickBuf);
          pickBlendedFrames(toRt, story.chapters[trans.toIndex].localProgress, allowBlendNow, toPickBuf);
          canvasSignature = `MC:${trans.kind}:${Math.round(trans.progress * 1000)}|${trans.fromIndex}:${blendSignature(fromPickBuf)}:${fromRt.decodeRevision}|${trans.toIndex}:${blendSignature(toPickBuf)}:${toRt.decodeRevision}@${parallaxSig}`;
        } else {
          const idx = story.activeIndex;
          const rt = runtimesRef.current[idx];
          pickBlendedFrames(rt, liveLocalP, allowBlendNow, singlePickBuf);
          const curtainSig = cP > 0.001 ? `:X${Math.round(cP * 200)}` : '';
          const casasSig =
            MEDIA_CHAPTERS[idx]?.id === 'imoveis' && !reducedMotion
              ? `:C${Math.round(liveLocalP * 180)}`
              : '';
          canvasSignature = `S:${idx}:${blendSignature(singlePickBuf)}:${rt.decodeRevision}${casasSig}${curtainSig}@${parallaxSig}`;
        }
        if (canvasSignature !== a.lastCanvasSignature) {
          shouldDrawCanvas = true;
          a.lastCanvasSignature = canvasSignature;
        }
      }

      if (shouldDrawCanvas) {
        a.forceCanvasDraw = false;

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#0D0E10';
        ctx.fillRect(0, 0, logicalW, logicalH);

        if (trans) {
          const fromCh = story.chapters[trans.fromIndex];
          const toCh = story.chapters[trans.toIndex];
          const fromRt = runtimesRef.current[trans.fromIndex];
          const toRt = runtimesRef.current[trans.toIndex];

          if (isViewportMobile) {
            // Native Mobile Touch Mode transition:
            // Outgoing scene stays solid (alpha = 1) with a gentle flat #0D0E10 dim;
            // Incoming scene crossfades cleanly 0 -> 1 via source-over globalAlpha directly on main canvas.
            // Zero scratchCanvas, zero destination-in, zero rotation/offsetX, zero drawMatchCutAtmosphere.
            const fadeT = trans.progress;
            if (fromPickBuf.source && fadeT < 0.998) {
              ctx.globalAlpha = 1;
              drawSourceOnContext(
                ctx,
                MEDIA_CHAPTERS[trans.fromIndex].id,
                fromPickBuf.source,
                fromCh.localProgress,
                1,
                fromRt.frameCount > 0,
                0,
                0,
                false,
                0,
                fromPickBuf.blendSource,
                fromPickBuf.blendT
              );
              if (fadeT > 0.002) {
                ctx.globalAlpha = fadeT * 0.22;
                ctx.fillStyle = '#0D0E10';
                ctx.fillRect(0, 0, logicalW, logicalH);
              }
            }

            if (toPickBuf.source && fadeT > 0.002) {
              ctx.globalAlpha = fadeT;
              drawSourceOnContext(
                ctx,
                MEDIA_CHAPTERS[trans.toIndex].id,
                toPickBuf.source,
                toCh.localProgress,
                1,
                toRt.frameCount > 0,
                0,
                0,
                false,
                0,
                toPickBuf.blendSource,
                toPickBuf.blendT
              );
            }
            ctx.globalAlpha = 1;
          } else {
            const vec = computeMatchCutVectors(
              trans.kind,
              trans.progress,
              logicalW,
              logicalH,
              true
            );

            const useDualComposite = trans.outAlpha > 0.002 && trans.inAlpha > 0.002;

            // 1. Outgoing scene stays in live motion while executing its unique chapter exit
            if (fromPickBuf.source && trans.outAlpha > 0.002) {
              ctx.save();
              ctx.globalAlpha = trans.outAlpha;
              drawSourceOnContext(
                ctx,
                MEDIA_CHAPTERS[trans.fromIndex].id,
                fromPickBuf.source,
                fromCh.localProgress,
                vec.outScale,
                fromRt.frameCount > 0,
                vec.outOffsetX,
                vec.outOffsetY,
                useDualComposite || Math.abs(vec.outRotateRad) > 0.001,
                vec.outRotateRad,
                fromPickBuf.blendSource,
                fromPickBuf.blendT
              );
              ctx.restore();
            }

            // 2. Incoming scene is already alive and inherits exact camera momentum (zero hard clip cut!)
            if (toPickBuf.source && trans.inAlpha > 0.002) {
              ctx.save();
              ctx.globalAlpha = trans.inAlpha;
              drawSourceOnContext(
                ctx,
                MEDIA_CHAPTERS[trans.toIndex].id,
                toPickBuf.source,
                toCh.localProgress,
                vec.inScale,
                toRt.frameCount > 0,
                vec.inOffsetX,
                vec.inOffsetY,
                useDualComposite || Math.abs(vec.inRotateRad) > 0.001,
                vec.inRotateRad,
                toPickBuf.blendSource,
                toPickBuf.blendT
              );
              ctx.restore();
            }

            // 3. On desktop, modulate editorial scrim smoothly by midpointPeak (zero brightness snap at boundary start/end!)
            if (trans.midpointPeak > 0.01) {
              if (!cachedTransLeftScrim || !cachedTransRightScrim || cachedDesktopScrimW !== logicalW) {
                cachedDesktopScrimW = logicalW;
                cachedTransLeftScrim = ctx.createLinearGradient(0, 0, logicalW * 0.62, 0);
                cachedTransLeftScrim.addColorStop(0, '#0D0E10');
                cachedTransLeftScrim.addColorStop(0.58, 'rgba(13, 14, 16, 0.82)');
                cachedTransLeftScrim.addColorStop(1, 'rgba(13, 14, 16, 0)');

                cachedTransRightScrim = ctx.createLinearGradient(logicalW * 0.84, 0, logicalW, 0);
                cachedTransRightScrim.addColorStop(0, 'rgba(13, 14, 16, 0)');
                cachedTransRightScrim.addColorStop(1, '#0D0E10');
              }
              ctx.save();
              ctx.globalAlpha = trans.midpointPeak;
              ctx.fillStyle = cachedTransLeftScrim;
              ctx.fillRect(0, 0, logicalW * 0.64, logicalH);
              ctx.fillStyle = cachedTransRightScrim;
              ctx.fillRect(logicalW * 0.84, 0, logicalW * 0.16, logicalH);
              ctx.restore();
            }

            // 4. Signature optical atmosphere (desktop only)
            drawMatchCutAtmosphere(
              ctx,
              trans.kind,
              trans.progress,
              vec.bridgeRgba,
              trans.midpointPeak,
              logicalW,
              logicalH,
              true
            );
          }
        } else {
          const idx = story.activeIndex;
          const ch = story.chapters[idx];
          const rt = runtimesRef.current[idx];
          if (singlePickBuf.source) {
            const isLastChapter = idx === MEDIA_CHAPTERS.length - 1;
            const exitScale = isLastChapter ? curtainExit.mediaScale : 1;
            const exitOffsetY = isLastChapter ? curtainExit.mediaOffsetYFrac * logicalH : 0;
            const settledScale = isViewportMobile ? exitScale : ch.depthScale * exitScale;
            ctx.save();
            if (isLastChapter && curtainExit.mediaOpacity < 0.999) {
              ctx.globalAlpha = curtainExit.mediaOpacity;
            }
            drawSourceOnContext(
              ctx,
              MEDIA_CHAPTERS[idx].id,
              singlePickBuf.source,
              liveLocalP,
              settledScale,
              rt.frameCount > 0,
              0,
              exitOffsetY,
              false,
              0,
              singlePickBuf.blendSource,
              singlePickBuf.blendT
            );
            ctx.restore();
          }
        }

        ctx.restore();

        if (casActive && enhancer) {
          const isMobVp = logicalW < 768;
          let enhancerParams = resolveHeroEnhancerParams(budgetRef.current.tier, {
            isMobileViewport: isMobVp,
            downgraded: casDowngraded,
            chapterId: MEDIA_CHAPTERS[story.activeIndex]?.id,
          });
          if (trans && enhancerParams.enabled) {
            const fromP = resolveHeroEnhancerParams(budgetRef.current.tier, {
              isMobileViewport: isMobVp,
              downgraded: casDowngraded,
              chapterId: MEDIA_CHAPTERS[trans.fromIndex]?.id,
            });
            const toP = resolveHeroEnhancerParams(budgetRef.current.tier, {
              isMobileViewport: isMobVp,
              downgraded: casDowngraded,
              chapterId: MEDIA_CHAPTERS[trans.toIndex]?.id,
            });
            const mt = trans.progress;
            enhancerParams = {
              enabled: true,
              sharpness: fromP.sharpness + (toP.sharpness - fromP.sharpness) * mt,
              clarity: fromP.clarity + (toP.clarity - fromP.clarity) * mt,
              vibrance: fromP.vibrance + (toP.vibrance - fromP.vibrance) * mt,
            };
          }
          const presented = enhancer.present(canvas, enhancerParams);
          if (presented) {
            if (glCanvas && glCanvas.style.opacity !== '1') {
              glCanvas.style.opacity = '1';
            }
          } else {
            casDowngraded = true;
            enhancer.dispose();
            enhancer = null;
            casActive = false;
            syncPresentationLayer(false);
          }
        }
      }

      // Viewport-gated DOM updates: mutate ONLY the active viewport's visible chapters & promote GPU layers on demand
      const lastChapterIndex = story.chapters.length - 1;
      for (let i = 0; i < story.chapters.length; i++) {
        const ch = story.chapters[i];
        const isLastChapter = i === lastChapterIndex;
        const exitState =
          isLastChapter && cP > 0.001
            ? computeShowcaseExitCurtainState(cP, reducedMotion, isViewportMobile)
            : null;
        const maxCopyAlpha = Math.max(ch.copyOpacity, ch.titleReveal, ch.subtitleOpacity, ch.ctaOpacity);
        const isVisibleNow = maxCopyAlpha > 0.005 && (!exitState || exitState.titleOpacity > 0.005);

        if (!isViewportMobile) {
          if (!isVisibleNow && a.hiddenDesktopChapters[i]) continue;
          const dEl = desktopCopyRefs.current[i];
          if (!dEl) continue;

          if (!isVisibleNow) {
            writeStyle(dEl, 'opacity', '0');
            writeStyle(dEl, 'pointerEvents', 'none');
            writeStyle(dEl, 'willChange', 'auto');
            a.hiddenDesktopChapters[i] = true;
            continue;
          }

          a.hiddenDesktopChapters[i] = false;
          const isInteractive = ch.copyOpacity > 0.25 && (!exitState || exitState.allowPointerEvents);
          const desktopKin = computeChapterTextKinematics(i, ch, {
            reducedMotion,
            isMobile: false,
          });
          const subOpacity = reducedMotion ? ch.copyOpacity : ch.subtitleOpacity;
          const ctaOp = reducedMotion ? ch.copyOpacity : ch.ctaOpacity;

          writeStyle(dEl, 'willChange', 'transform');
          writeStyle(dEl, 'opacity', '1');
          writeStyle(dEl, 'transform', desktopKin.containerTransform);
          writeStyle(dEl, 'pointerEvents', isInteractive ? 'auto' : 'none');

          const dTitle = desktopTitleRefs.current[i];
          if (dTitle) {
            writeStyle(dTitle, 'transformOrigin', desktopKin.titleOrigin);
            writeStyle(dTitle, 'clipPath', desktopKin.titleClipPath);
            writeStyle(
              dTitle,
              'transform',
              exitState
                ? `${desktopKin.titleTransform} translate3d(0px, ${exitState.titleShiftY.toFixed(1)}px, 0)`
                : desktopKin.titleTransform
            );
            writeStyle(dTitle, 'opacity', (ch.titleReveal * (exitState ? exitState.titleOpacity : 1)).toFixed(3));
          }
          const dSub = desktopSubRefs.current[i];
          if (dSub) {
            writeStyle(dSub, 'opacity', (subOpacity * (exitState ? exitState.subtitleOpacity : 1)).toFixed(3));
            writeStyle(
              dSub,
              'transform',
              exitState
                ? `${desktopKin.subTransform} translate3d(0px, ${exitState.subtitleShiftY.toFixed(1)}px, 0)`
                : desktopKin.subTransform
            );
          }
          const dCta = desktopCtaRefs.current[i];
          if (dCta) {
            writeStyle(dCta, 'opacity', (ctaOp * (exitState ? exitState.ctaOpacity : 1)).toFixed(3));
            writeStyle(
              dCta,
              'transform',
              exitState
                ? `${desktopKin.ctaTransform} translate3d(0px, ${exitState.ctaShiftY.toFixed(1)}px, 0) scale(${exitState.ctaScale.toFixed(3)})`
                : desktopKin.ctaTransform
            );
          }
        } else {
          if (!isVisibleNow && a.hiddenMobileChapters[i]) continue;
          const mEl = mobileCopyRefs.current[i];
          if (!mEl) continue;

          if (!isVisibleNow) {
            writeStyle(mEl, 'opacity', '0');
            writeStyle(mEl, 'pointerEvents', 'none');
            writeStyle(mEl, 'willChange', 'auto');
            const mCtaHidden = mobileCtaRefs.current[i];
            if (mCtaHidden) writeStyle(mCtaHidden, 'willChange', 'auto');
            a.hiddenMobileChapters[i] = true;
            continue;
          }

          a.hiddenMobileChapters[i] = false;
          const isInteractive = ch.copyOpacity > 0.25 && (!exitState || exitState.allowPointerEvents);
          const mobileKin = computeChapterTextKinematics(i, ch, {
            reducedMotion,
            isMobile: true,
          });
          const subOpacity = reducedMotion ? ch.copyOpacity : ch.subtitleOpacity;
          const ctaOp = reducedMotion ? ch.copyOpacity : ch.ctaOpacity;

          writeStyle(mEl, 'willChange', 'transform');
          writeStyle(mEl, 'opacity', '1');
          writeStyle(mEl, 'transform', mobileKin.containerTransform);
          writeStyle(mEl, 'pointerEvents', isInteractive ? 'auto' : 'none');

          const mTitle = mobileTitleRefs.current[i];
          if (mTitle) {
            writeStyle(mTitle, 'transformOrigin', mobileKin.titleOrigin);
            writeStyle(mTitle, 'clipPath', mobileKin.titleClipPath);
            writeStyle(
              mTitle,
              'transform',
              exitState
                ? `${mobileKin.titleTransform} translate3d(0px, ${exitState.titleShiftY.toFixed(1)}px, 0)`
                : mobileKin.titleTransform
            );
            writeStyle(mTitle, 'opacity', (ch.titleReveal * (exitState ? exitState.titleOpacity : 1)).toFixed(3));
          }
          const mSub = mobileSubRefs.current[i];
          if (mSub) {
            writeStyle(mSub, 'opacity', (subOpacity * (exitState ? exitState.subtitleOpacity : 1)).toFixed(3));
            writeStyle(
              mSub,
              'transform',
              exitState
                ? `${mobileKin.subTransform} translate3d(0px, ${exitState.subtitleShiftY.toFixed(1)}px, 0)`
                : mobileKin.subTransform
            );
          }
          const mCta = mobileCtaRefs.current[i];
          if (mCta) {
            writeStyle(mCta, 'willChange', 'transform');
            writeStyle(mCta, 'opacity', (ctaOp * (exitState ? exitState.ctaOpacity : 1)).toFixed(3));
            writeStyle(
              mCta,
              'transform',
              exitState
                ? `${mobileKin.ctaTransform} translate3d(0px, ${exitState.ctaShiftY.toFixed(1)}px, 0) scale(${exitState.ctaScale.toFixed(3)})`
                : mobileKin.ctaTransform
            );
          }
        }
      }

      // Smooth full-stage obsidian depth veil behind the rising #F8F8F6 sheet + independent bottom cue exit
      if (exitVeilRef.current) {
        writeStyle(exitVeilRef.current, 'opacity', curtainExit.veilOpacity.toFixed(3));
      }
      if (bottomCueRef.current) {
        writeStyle(bottomCueRef.current, 'opacity', curtainExit.hudOpacity.toFixed(3));
        writeStyle(bottomCueRef.current, 'transform', `translate3d(0px, ${curtainExit.hudShiftY.toFixed(1)}px, 0)`);
        writeStyle(bottomCueRef.current, 'pointerEvents', curtainExit.allowPointerEvents ? 'auto' : 'none');
      }
    };

    let rafId = 0;
    let lastTickTime = 0;

    ensure2dFrameReady = () => {
      const prevCasActive = casActive;
      casActive = false;
      a.forceCanvasDraw = true;
      renderFrame();
      casActive = prevCasActive;
    };

    const tick = (now: number) => {
      rafId = 0;
      if (document.hidden || !isVisibleRef.current) {
        lastTickTime = 0;
        return;
      }

      const rawDeltaMs = lastTickTime > 0 ? now - lastTickTime : 8.33;
      const dtSec = Math.max(0.002, Math.min(0.05, rawDeltaMs / 1000));
      const isMobile = logicalW < 1024;
      const input = getScrollInputState();

      // Sample native window.scrollY against the consistent 100svh track ruler
      const { trackTop, storyDistance, curtainDistance } = trackMetricsRef.current;
      const liveScroll = computeDirectShowcaseProgress(
        window.scrollY,
        trackTop,
        storyDistance,
        curtainDistance
      );
      a.targetProgress = liveScroll.storyProgress;
      a.targetCurtainProgress = liveScroll.curtainProgress;

      const profile = getScrollPhysicsProfile(input.modality, {
        hasLenis: hasSmoothWheelRef.current && input.modality === 'mouse-wheel',
        reducedMotion,
        isTouchDragging: input.isTouchDragging,
      });

      // Native Mobile Touch Mode: 1:1 direct thumb tracking while dragging (zero drag lag),
      // smooth exponential coast (20) after finger release. Desktop remains unchanged.
      const isTouchLike = isMobile || input.modality === 'touch';
      const directTouchDrag = isTouchLike && input.isTouchDragging;
      const storyStiffness = isTouchLike
        ? 20
        : Math.max(14, Math.min(18, profile.storyResponsiveness));
      const curtainStiffness = isTouchLike ? 20 : 17;
      const settleEps = 0.0001;

      const nextP = directTouchDrag
        ? a.targetProgress
        : stepResponsiveScrollProgress(a.currentProgress, a.targetProgress, {
            dtSec,
            responsiveness: storyStiffness,
            epsilon: settleEps,
            reducedMotion,
          });
      const nextCP = directTouchDrag
        ? a.targetCurtainProgress
        : stepResponsiveScrollProgress(a.currentCurtainProgress, a.targetCurtainProgress, {
            dtSec,
            responsiveness: curtainStiffness,
            epsilon: settleEps,
            reducedMotion,
          });

      const allowParallax = profile.allowPointerParallax && !isMobile && !reducedMotion;
      const targetMx = allowParallax ? a.mouseX : 0;
      const targetMy = allowParallax ? a.mouseY : 0;
      const pointerAlpha = reducedMotion ? 1 : 1 - Math.exp(-8.5 * dtSec);
      const nextMx = allowParallax ? lerpProgress(a.smoothMouseX, targetMx, pointerAlpha, 0.002) : 0;
      const nextMy = allowParallax ? lerpProgress(a.smoothMouseY, targetMy, pointerAlpha, 0.002) : 0;

      const changed =
        nextP !== a.currentProgress ||
        nextCP !== a.currentCurtainProgress ||
        nextMx !== a.smoothMouseX ||
        nextMy !== a.smoothMouseY;

      a.currentProgress = nextP;
      a.currentCurtainProgress = nextCP;
      a.smoothMouseX = nextMx;
      a.smoothMouseY = nextMy;

      if (changed || a.needsDraw) {
        a.needsDraw = false;
        const tickStartMs = performance.now();
        renderFrame();
        const cpuDrawMs = Math.max(0.05, performance.now() - tickStartMs);

        // Opt-in ?perf=1 console telemetry comparing hero vs. transition tick CPU time (zero overhead when off)
        if (perfEnabled) {
          if (lastFrameInTransition) {
            perfTransSum += cpuDrawMs;
            perfTransCount += 1;
            if (cpuDrawMs > perfTransMax) perfTransMax = cpuDrawMs;
          } else {
            perfHeroSum += cpuDrawMs;
            perfHeroCount += 1;
            if (cpuDrawMs > perfHeroMax) perfHeroMax = cpuDrawMs;
          }
          const totalSamples = perfHeroCount + perfTransCount;
          if (totalSamples >= 12 && (now - perfLastLogAt >= 1200 || totalSamples % 40 === 0)) {
            perfLastLogAt = now;
            const heroAvg = perfHeroCount > 0 ? perfHeroSum / perfHeroCount : 0;
            const transAvg = perfTransCount > 0 ? perfTransSum / perfTransCount : 0;
            (window as Window & { __SHOWCASE_PERF__?: Record<string, number> }).__SHOWCASE_PERF__ = {
              heroAvgMs: Number(heroAvg.toFixed(2)),
              heroMaxMs: Number(perfHeroMax.toFixed(2)),
              heroFrames: perfHeroCount,
              transAvgMs: Number(transAvg.toFixed(2)),
              transMaxMs: Number(perfTransMax.toFixed(2)),
              transFrames: perfTransCount,
              dpr: Number(dpr.toFixed(2)),
              canvasW: canvas.width,
              canvasH: canvas.height,
            };
            console.info(
              `[Showcase Perf] hero=${heroAvg.toFixed(2)}ms avg (max ${perfHeroMax.toFixed(2)}ms, n=${perfHeroCount}) | trans=${transAvg.toFixed(2)}ms avg (max ${perfTransMax.toFixed(2)}ms, n=${perfTransCount}) | dpr=${dpr.toFixed(2)} (${canvas.width}x${canvas.height})`
            );
          }
        }

        // Apply any deferred DPR step-down strictly once settled outside an active chapter transition
        if (pendingDprDowngrade && !lastFrameInTransition && dynamicDprCeiling > 1) {
          pendingDprDowngrade = false;
          dynamicDprCeiling = isMobile ? 1 : 1.25;
          dynamicSmoothing = isMobile ? 'low' : 'medium';
          syncSize(true);
          a.needsDraw = false;
          renderFrame();
        }

        // Measure real CPU renderFrame() time on mobile (never false-trips on normal 60Hz 16.67ms vsync)
        if (lastTickTime > 0 && isMobile && dynamicBlend) {
          if (mobileBlendGuard.record(cpuDrawMs)) {
            dynamicBlend = false;
            a.forceCanvasDraw = true;
          }
        }

        const activeWatchdog = isMobile ? watchdog : desktopWatchdog;
        if (lastTickTime > 0 && (casActive || dynamicBlend || dynamicDprCeiling > 1)) {
          if (activeWatchdog.recordFrameDelta(rawDeltaMs)) {
            if (casActive) {
              casDowngraded = true;
              ensure2dFrameReady?.();
              enhancer?.dispose();
              enhancer = null;
              casActive = false;
              syncPresentationLayer(false);
              activeWatchdog.reset();
            } else if (dynamicBlend) {
              dynamicBlend = false;
              a.forceCanvasDraw = true;
              activeWatchdog.reset();
            } else if (dynamicDprCeiling > 1) {
              if (lastFrameInTransition) {
                pendingDprDowngrade = true;
              } else {
                dynamicDprCeiling = isMobile ? 1 : 1.25;
                dynamicSmoothing = isMobile ? 'low' : 'medium';
                syncSize(true);
                a.needsDraw = false;
                renderFrame();
              }
            }
          }
        }
        lastTickTime = now;
      } else {
        lastTickTime = 0;
      }

      // Sleep/idle rAF immediately when settled (< 0.0001) until the next scroll event
      const stillSettling =
        (!reducedMotion &&
          (Math.abs(a.targetProgress - a.currentProgress) > settleEps ||
            Math.abs(a.targetCurtainProgress - a.currentCurtainProgress) > settleEps)) ||
        (allowParallax &&
          (Math.abs(targetMx - a.smoothMouseX) > 0.002 ||
            Math.abs(targetMy - a.smoothMouseY) > 0.002)) ||
        a.needsDraw;

      if (stillSettling) {
        rafId = requestAnimationFrame(tick);
      } else {
        lastTickTime = 0;
      }
    };

    wakeLoopRef.current = () => {
      if (rafId === 0 && !document.hidden && isVisibleRef.current) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const unsubscribeInput = subscribeScrollInput(() => {
      wakeLoopRef.current();
    });

    wakeLoopRef.current();

    return () => {
      if (rafId !== 0) cancelAnimationFrame(rafId);
      wakeLoopRef.current = () => {};
      unsubscribeInput();
      ro.disconnect();
      window.removeEventListener('pointermove', handlePointerMove);
      enhancer?.dispose();
      enhancer = null;
    };
  }, [
    reducedMotion,
    budget.dprCap,
    budget.smoothingQuality,
    budget.enableHeroEnhancer,
    budget.enableFrameBlend,
    budget.tier,
  ]);

  const activeChapter = MEDIA_CHAPTERS[activeIndex] ?? MEDIA_CHAPTERS[0];
  const nextChapter = MEDIA_CHAPTERS[activeIndex + 1] ?? null;
  const activeRuntime = runtimesRef.current[activeIndex];
  const activeMediaMode = activeRuntime && activeRuntime.frameCount > 0 ? 'frames' : 'poster';

  return (
    <section
      ref={trackRef}
      data-continuous-track="true"
      data-testid="continuous-showcase"
      data-active-chapter={activeChapter.id}
      data-chapter-index={activeChapter.index}
      data-media-mode={activeMediaMode}
      data-device-tier={budget.tier}
      data-hero-enhancer={enhancerMode}
      className="relative z-10 w-full bg-canvas-dark h-[480svh] lg:h-[940svh] touch-pan-y"
    >
      {/* Seamless Scroll Anchor Markers for #smartphones .. #imoveis (mapped across story track, excluding +100svh curtain handoff) */}
      {MEDIA_CHAPTERS.map((chapter, idx) => {
        const anchor = getChapterAnchorProgress(idx, MEDIA_CHAPTERS.length);
        return (
          <div
            key={chapter.id}
            id={chapter.id}
            data-testid={`chapter-${chapter.id}`}
            aria-hidden="true"
            style={{ top: `calc((100% - 200svh) * ${anchor})` }}
            className="pointer-events-none absolute left-0 w-px h-px"
          />
        );
      })}

      {/* Single Pinned 100svh Cinema Viewport */}
      <div
        ref={stageRef}
        className="sticky top-0 w-full h-[100svh] overflow-clip bg-canvas-dark touch-pan-y"
      >
        {/* Unified 2D Cinema Canvas with 4 Bespoke Geometric Transitions */}
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="absolute inset-0 z-0 w-full h-full block pointer-events-none"
        />

        {/* Adaptive GPU Contrast-Adaptive Sharpening (CAS) Presenter Layer */}
        <canvas
          ref={glCanvasRef}
          data-testid="hero-cas-canvas"
          aria-hidden="true"
          style={{ opacity: 0 }}
          className="absolute inset-0 z-0 w-full h-full block pointer-events-none"
        />

        {/* Subtle Atmospheric Studio Glow — Dual-Layer Opacity Crossfade Synchronized With Seam Alpha */}
        <div
          ref={ambientGlowFromRef}
          aria-hidden="true"
          style={{ background: AMBIENT_GLOWS[MEDIA_CHAPTERS[0].ambientHue], opacity: 1 }}
          className="pointer-events-none absolute inset-0 z-10"
        />
        <div
          ref={ambientGlowToRef}
          aria-hidden="true"
          style={{ background: AMBIENT_GLOWS[MEDIA_CHAPTERS[1].ambientHue], opacity: 0 }}
          className="pointer-events-none absolute inset-0 z-10"
        />

        {/* Top Dark Studio Veil (22% viewport height) concealing bright studio ceiling light & protecting Header */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 inset-x-0 z-20 h-[22svh] min-h-[154px] max-h-[224px] top-studio-scrim"
        />

        {/* Unified HUD Overlay (Desktop Left Anchor + Mobile Multi-Layer Bottom Scrim) */}
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-end lg:justify-between">
          <div className="hidden lg:block h-24 shrink-0" />

          {/* Desktop Center-Left Copy + Opposite Near-Center CTA Button */}
          <div className="hidden lg:flex max-w-[1440px] w-full mx-auto px-12 my-auto box-border">
            <div className="relative w-full min-h-[260px]">
              {MEDIA_CHAPTERS.map((chapter, idx) => {
                const ctaUrl = resolveChapterCtaUrl(chapter, vipUrl);
                const isCurrent = idx === activeIndex;
                return (
                  <div
                    key={chapter.id}
                    ref={(el) => {
                      desktopCopyRefs.current[idx] = el;
                    }}
                    aria-hidden={!isCurrent}
                    style={{
                      opacity: idx === 0 ? 1 : 0,
                      pointerEvents: idx === 0 ? 'auto' : 'none',
                    }}
                    className="hero-copy-layer absolute inset-x-0 top-1/2 -translate-y-1/2 flex items-center pr-14"
                  >
                    <div className="w-[48%] max-w-xl shrink-0 pr-6 lg:translate-y-7 xl:translate-y-9">
                      <h2
                        ref={(el) => {
                          desktopTitleRefs.current[idx] = el;
                        }}
                        style={{ textWrap: 'balance' }}
                        className="font-display font-bold uppercase text-[2.75rem] xl:text-[3.45rem] leading-[1.05] tracking-[0.07em] text-ivory"
                      >
                        {renderBrandLogotypeTitle(chapter)}
                      </h2>

                      <div
                        ref={(el) => {
                          desktopSubRefs.current[idx] = el;
                        }}
                      >
                        <p
                          className={
                            chapter.id === 'imoveis'
                              ? 'mt-4 font-sans text-[14px] sm:text-[15px] leading-[1.42] tracking-[0.005em] font-normal text-[#A1A6B3] max-w-[36ch] [text-wrap:pretty] antialiased'
                              : 'mt-4 font-sans text-[15px] leading-[1.48] tracking-[0.005em] font-normal text-[#A1A6B3] max-w-[34ch] [text-wrap:pretty] antialiased'
                          }
                        >
                          {renderCleanSansTagline(chapter)}
                        </p>
                      </div>
                    </div>

                    <div className="flex-1 flex items-center justify-start pl-6 xl:pl-12 pt-36 xl:pt-44">
                      <a
                        ref={(el) => {
                          desktopCtaRefs.current[idx] = el;
                        }}
                        href={ctaUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={chapter.inquiryLabel}
                        data-cta-target={chapter.ctaTarget}
                        data-cta-style={chapter.ctaStyle}
                        tabIndex={isCurrent ? 0 : -1}
                        className={
                          chapter.ctaStyle === 'icon'
                            ? 'group btn-glass w-12 h-12 rounded-full inline-flex items-center justify-center text-ivory focus-ivory'
                            : 'group btn-glass min-h-[46px] pl-6 pr-5 rounded-full inline-flex items-center justify-center gap-2 font-sans text-[14px] font-medium text-ivory whitespace-nowrap focus-ivory'
                        }
                      >
                        {chapter.ctaStyle === 'text' ? <span>{chapter.inquiryLabel}</span> : null}
                        <ArrowUpRight
                          className={
                            chapter.ctaStyle === 'icon'
                              ? 'w-5 h-5 shrink-0 text-ivory transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5'
                              : 'w-4 h-4 shrink-0 text-ivory/80 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5'
                          }
                          strokeWidth={2}
                          aria-hidden="true"
                        />
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Multi-Layer Bottom Reading Safe-Zone Scrim + Mobile HUD */}
          <div
            ref={bottomHudRef}
            className="bottom-studio-scrim w-full max-w-full pt-24 pb-safe-stage md:pb-8 box-border"
          >
            <div className="w-full max-w-[1440px] mx-auto px-5 sm:px-8 md:px-12 box-border">
              <div className="lg:hidden relative w-full max-w-full min-h-[168px] sm:min-h-[184px]">
                {MEDIA_CHAPTERS.map((chapter, idx) => {
                  const ctaUrl = resolveChapterCtaUrl(chapter, vipUrl);
                  const isCurrent = idx === activeIndex;
                  return (
                    <div
                      key={chapter.id}
                      ref={(el) => {
                        mobileCopyRefs.current[idx] = el;
                      }}
                      aria-hidden={!isCurrent}
                      style={{
                        opacity: idx === 0 ? 1 : 0,
                        pointerEvents: idx === 0 ? 'auto' : 'none',
                      }}
                      className="hero-copy-layer absolute inset-x-0 bottom-0 w-full max-w-full box-border"
                    >
                      <div className="pr-4 sm:pr-10">
                        <h2
                          ref={(el) => {
                            mobileTitleRefs.current[idx] = el;
                          }}
                          style={{ textWrap: 'balance' }}
                          className="font-display font-bold uppercase text-[clamp(1.85rem,7.8vw,2.65rem)] leading-[1.06] tracking-[0.065em] text-ivory"
                        >
                          {renderBrandLogotypeTitle(chapter)}
                        </h2>

                        <div
                          ref={(el) => {
                            mobileSubRefs.current[idx] = el;
                          }}
                        >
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
                      </div>

                      <div
                        ref={(el) => {
                          mobileCtaRefs.current[idx] = el;
                        }}
                        className="mt-1 sm:mt-2 w-full flex items-center justify-end pr-6 sm:pr-14"
                      >
                        <a
                          href={ctaUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={chapter.inquiryLabel}
                          data-cta-target={chapter.ctaTarget}
                          data-cta-style={chapter.ctaStyle}
                          tabIndex={isCurrent ? 0 : -1}
                          className={
                            chapter.ctaStyle === 'icon'
                              ? 'group btn-glass w-12 h-12 rounded-full inline-flex items-center justify-center text-ivory focus-ivory'
                              : 'group btn-glass min-h-[46px] pl-5 pr-4 rounded-full inline-flex items-center justify-center gap-2 font-sans text-[14px] font-medium text-ivory whitespace-nowrap focus-ivory'
                          }
                        >
                          {chapter.ctaStyle === 'text' ? <span>{chapter.inquiryLabel}</span> : null}
                          <ArrowUpRight
                            className={
                              chapter.ctaStyle === 'icon'
                                ? 'w-5 h-5 shrink-0 text-ivory transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5'
                                : 'w-4 h-4 shrink-0 text-ivory/85 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5'
                            }
                            strokeWidth={2}
                            aria-hidden="true"
                          />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Live 1px Chapter Progress Hairline + Clean Advance Cue (exits independently ahead of rising white sheet) */}
              <div
                ref={bottomCueRef}
                className="mt-4 lg:mt-0 relative pt-3 lg:pt-0 will-change-transform"
              >
                <div
                  aria-hidden="true"
                  className="lg:hidden absolute top-0 inset-x-0 h-px bg-white/10 overflow-hidden"
                >
                  <div
                    ref={liveProgressBarRef}
                    style={{ transformOrigin: 'left center', transform: 'scaleX(0.02)' }}
                    className="w-full h-full bg-ivory/80 will-change-transform"
                  />
                </div>

                <div className="flex items-center justify-between lg:justify-center">
                  <span className="lg:hidden font-sans text-[12px] text-stone select-none">
                    {activeIndex === 0 ? activeChapter.scrollCue : 'A seguir'}
                  </span>

                  <button
                    type="button"
                    onClick={() => onSelectTarget(nextChapter ? nextChapter.id : 'presenca')}
                    data-testid="mobile-next-chapter"
                    className="pointer-events-auto lg:hidden min-h-[44px] -my-2 pl-3 inline-flex items-center gap-1.5 font-sans text-[12.5px] font-medium text-ivory touch-press focus-ivory cursor-pointer whitespace-nowrap"
                  >
                    <span>{nextChapter ? nextChapter.title : 'Quem somos'}</span>
                    <ArrowDown className="w-3.5 h-3.5 text-stone" aria-hidden="true" />
                  </button>

                  <span className="hidden lg:inline font-sans text-[12.5px] text-stone/80 select-none">
                    {activeChapter.scrollCue}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Permanent subtle bottom edge melt to #0D0E10 (sits beneath z-20 HUD copy/buttons) + full-stage obsidian depth veil during white sheet entry */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-[15] h-[18svh] min-h-[112px] max-h-[180px] showcase-exit-feather opacity-95"
        />
        <div
          ref={exitVeilRef}
          aria-hidden="true"
          style={{ opacity: 0 }}
          className="pointer-events-none absolute inset-0 z-[16] bg-[#0D0E10]"
        />
      </div>
    </section>
  );
}
