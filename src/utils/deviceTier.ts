export type DeviceTier = 'ultra' | 'balanced' | 'lite';

export interface DeviceSignals {
  viewportWidth: number;
  devicePixelRatio: number;
  isCoarsePointer: boolean;
  deviceMemoryGb?: number;
  hardwareConcurrency?: number;
  effectiveConnectionType?: string;
  saveData?: boolean;
  reducedMotion?: boolean;
}

export interface AdaptiveRenderBudget {
  tier: DeviceTier;
  isMobileViewport: boolean;
  isCoarsePointer: boolean;
  /** Maximum canvas backing-store DPR (prevents 3x Retina fill-rate saturation on budget GPUs) */
  dprCap: number;
  /** Keep every Nth frame in memory (1 = all 60fps, 2 = 30 frames, 3 = 20 frames, 4 = 15 frames) */
  frameStride: number;
  /** Pass-1 sparse keyframe stride so 0..100% scrubbing works within ~300ms on slow networks */
  keyframeStride: number;
  /** Parallel image decode batch size to avoid main-thread stalls */
  decodeBatchSize: number;
  /** How many chapters away from activeIndex to retain decoded ImageBitmaps before evicting */
  retentionRadius: number;
  /** Canvas resampling quality tuned to GPU fill-rate budget */
  smoothingQuality: ImageSmoothingQuality;
  /** Lerp responsiveness (slightly tighter on mobile touch for snappy physical feel) */
  lerpFactor: number;
  /** Whether to run Lenis wheel smoothing (fine desktop pointers only; touch uses native 120Hz momentum) */
  useSmoothWheel: boolean;
  /** Whether to enable ScrollTrigger reveal animations in editorial epilogue */
  enableEditorialReveals: boolean;
  /** Whether to enable the lightweight GPU Contrast-Adaptive Sharpening pass on hero frames */
  enableHeroEnhancer: boolean;
  /** Whether to crossfade adjacent film frames during active motion for sub-frame fluidity */
  enableFrameBlend: boolean;
  /** Target decode pixel height ceiling for ImageBitmaps (cuts mobile RAM/VRAM by ~45% while preserving full 60-frame sequences) */
  maxDecodeHeight: number;
}

interface NavigatorConnectionLike {
  effectiveType?: string;
  saveData?: boolean;
}

interface NavigatorHardwareLike extends Navigator {
  deviceMemory?: number;
  connection?: NavigatorConnectionLike;
}

/**
 * Collects live browser hardware, pointer, and network hints safely (no throwing on Safari/Firefox).
 */
export function readBrowserDeviceSignals(reducedMotion = false): DeviceSignals {
  if (typeof window === 'undefined') {
    return {
      viewportWidth: 1440,
      devicePixelRatio: 1,
      isCoarsePointer: false,
      reducedMotion,
    };
  }

  const nav = navigator as NavigatorHardwareLike;
  const isCoarsePointer =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches ||
        window.matchMedia('(hover: none)').matches
      : false;

  return {
    viewportWidth: window.innerWidth,
    devicePixelRatio: window.devicePixelRatio || 1,
    isCoarsePointer,
    deviceMemoryGb: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined,
    hardwareConcurrency:
      typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : undefined,
    effectiveConnectionType: nav.connection?.effectiveType,
    saveData: Boolean(nav.connection?.saveData),
    reducedMotion,
  };
}

/**
 * Classifies a device into 'ultra', 'balanced', or 'lite' and returns tuned rendering,
 * decoding, and GPU memory budgets so even entry-level 2GB RAM Android devices on 3G
 * experience fluid high-ticket motion without OOM reloads or dropped frames.
 */
export function computeAdaptiveBudget(signals: DeviceSignals): AdaptiveRenderBudget {
  const isMobileViewport = signals.viewportWidth < 768;
  const isTabletOrMobile = signals.viewportWidth < 1024;
  const slowNetwork =
    signals.effectiveConnectionType === 'slow-2g' ||
    signals.effectiveConnectionType === '2g' ||
    signals.effectiveConnectionType === '3g';

  const lowMemory =
    typeof signals.deviceMemoryGb === 'number' && signals.deviceMemoryGb <= 3;
  const midMemory =
    typeof signals.deviceMemoryGb === 'number' && signals.deviceMemoryGb <= 4;
  const lowCores =
    typeof signals.hardwareConcurrency === 'number' && signals.hardwareConcurrency <= 4;

  let tier: DeviceTier = 'ultra';
  if (signals.saveData || slowNetwork || lowMemory || (isMobileViewport && lowCores)) {
    tier = 'lite';
  } else if (isTabletOrMobile || signals.isCoarsePointer || midMemory || lowCores) {
    tier = 'balanced';
  }

  if (tier === 'lite') {
    // Keep ALL original frames (frameStride = 1) at 60fps even on weak 2GB/4-core phones by
    // decoding ImageBitmaps at 960px height (~44% less RAM & GPU bandwidth) and evicting >1 chapter away.
    // Only step down to stride 2 when explicit OS Data Saver or 2G network is active.
    const extremeDataSaver =
      Boolean(signals.saveData) ||
      signals.effectiveConnectionType === 'slow-2g' ||
      signals.effectiveConnectionType === '2g';
    const stride = extremeDataSaver ? 2 : 1;
    return {
      tier,
      isMobileViewport,
      isCoarsePointer: signals.isCoarsePointer,
      dprCap: Math.min(signals.devicePixelRatio || 1, 1.2),
      frameStride: stride,
      keyframeStride: 6,
      decodeBatchSize: 2,
      retentionRadius: 1,
      smoothingQuality: 'medium',
      lerpFactor: signals.reducedMotion ? 1 : 0.14,
      useSmoothWheel: !signals.isCoarsePointer && !signals.reducedMotion,
      enableEditorialReveals: !signals.reducedMotion,
      enableHeroEnhancer: false,
      enableFrameBlend: !signals.reducedMotion && !extremeDataSaver,
      maxDecodeHeight: 960,
    };
  }

  if (tier === 'balanced') {
    return {
      tier,
      isMobileViewport,
      isCoarsePointer: signals.isCoarsePointer,
      dprCap: Math.min(signals.devicePixelRatio || 1, isMobileViewport ? 1.5 : 1.75),
      frameStride: 1,
      keyframeStride: 6,
      decodeBatchSize: isMobileViewport ? 3 : 4,
      retentionRadius: 1,
      smoothingQuality: isMobileViewport ? 'medium' : 'high',
      lerpFactor: signals.reducedMotion ? 1 : 0.14,
      useSmoothWheel: !signals.isCoarsePointer && !isTabletOrMobile && !signals.reducedMotion,
      enableEditorialReveals: !signals.reducedMotion,
      // Per-frame 2D->WebGL texture upload is a GPU readback stall on phone GPUs, and 720px
      // frames are already native-sharp at mobile DPR — keep CAS for desktop pointers only.
      enableHeroEnhancer: !isMobileViewport && !signals.isCoarsePointer,
      enableFrameBlend: !signals.reducedMotion,
      maxDecodeHeight: isMobileViewport ? 960 : 1280,
    };
  }

  return {
    tier: 'ultra',
    isMobileViewport,
    isCoarsePointer: signals.isCoarsePointer,
    dprCap: Math.min(signals.devicePixelRatio || 1, 2),
    frameStride: 1,
    keyframeStride: 5,
    decodeBatchSize: 6,
    retentionRadius: 2,
    smoothingQuality: 'high',
    lerpFactor: signals.reducedMotion ? 1 : 0.11,
    useSmoothWheel: !signals.isCoarsePointer && !signals.reducedMotion,
    enableEditorialReveals: !signals.reducedMotion,
    enableHeroEnhancer: !signals.isCoarsePointer,
    enableFrameBlend: !signals.reducedMotion,
    maxDecodeHeight: 1280,
  };
}

/**
 * Generates a 2-pass interlaced decode sequence for a chapter:
 *   Pass 1: Frame 0, final frame, and evenly spaced keyframes across [0..frameCount-1]
 *           so immediate full-range scrubbing is smooth within milliseconds.
 *   Pass 2: Remaining frames matching `frameStride` to fill silky motion fidelity.
 */
export function buildProgressiveFrameOrder(
  frameCount: number,
  frameStride = 1,
  keyframeStride = 6
): number[] {
  if (frameCount <= 0) return [];
  const safeStride = Math.max(1, Math.floor(frameStride));
  const safeKeyStride = Math.max(safeStride, Math.floor(keyframeStride));

  const seen = new Set<number>();
  const order: number[] = [];

  const pushUnique = (idx: number) => {
    if (idx >= 0 && idx < frameCount && !seen.has(idx)) {
      seen.add(idx);
      order.push(idx);
    }
  };

  // Priority anchors: opening frame + closing frame
  pushUnique(0);
  if (frameCount > 1) pushUnique(frameCount - 1);

  // Pass 1: Coarse keyframes spanning the entire animation arc
  for (let i = safeKeyStride; i < frameCount; i += safeKeyStride) {
    pushUnique(i);
  }

  // Pass 2: In-between frames respecting device stride budget
  for (let i = safeStride; i < frameCount; i += safeStride) {
    pushUnique(i);
  }

  return order;
}

/**
 * Returns chapter indices whose decoded ImageBitmaps lie outside the sliding retention window
 * and should be evicted via `ImageBitmap.close()` to keep mobile GPU memory low.
 */
export function getEvictableChapterIndices(
  activeIndex: number,
  chapterCount: number,
  retentionRadius: number
): number[] {
  const evictable: number[] = [];
  const safeRadius = Math.max(1, Math.floor(retentionRadius));
  for (let i = 0; i < chapterCount; i++) {
    if (Math.abs(i - activeIndex) > safeRadius) {
      evictable.push(i);
    }
  }
  return evictable;
}

/**
 * Silent runtime frame-time watchdog that monitors active scrubbing draw cost
 * and triggers a one-time smooth step-down if a mobile GPU sustains slow frames (> 28ms).
 */
export class FrameBudgetWatchdog {
  private slowStreak = 0;
  private downgraded = false;
  private readonly thresholdMs: number;
  private readonly maxStreak: number;

  constructor(thresholdMs = 28, maxStreak = 8) {
    this.thresholdMs = thresholdMs;
    this.maxStreak = maxStreak;
  }

  recordFrameDelta(deltaMs: number): boolean {
    if (this.downgraded) return false;
    // Ignore tab switches or idle pauses (> 140ms)
    if (!Number.isFinite(deltaMs) || deltaMs <= 0 || deltaMs > 140) {
      this.slowStreak = 0;
      return false;
    }

    if (deltaMs > this.thresholdMs) {
      this.slowStreak += 1;
      if (this.slowStreak >= this.maxStreak) {
        this.downgraded = true;
        return true;
      }
    } else {
      this.slowStreak = Math.max(0, this.slowStreak - 1);
    }
    return false;
  }

  hasDowngraded(): boolean {
    return this.downgraded;
  }

  reset(): void {
    this.slowStreak = 0;
    this.downgraded = false;
  }
}

/**
 * Exponential moving-average frame-time guard for 120Hz/60Hz sub-frame crossfade.
 * Monitors active scrolling frame times and trips automatically if the rolling average
 * exceeds `thresholdMs` (default 16ms on mobile) after `minSamples` warm-up frames,
 * dropping the second `drawImage` pass to lock in smooth frame pacing.
 */
export class MovingAverageFrameGuard {
  private emaMs = 0;
  private samples = 0;
  private tripped = false;
  private readonly thresholdMs: number;
  private readonly alpha: number;
  private readonly minSamples: number;

  constructor(thresholdMs = 16, alpha = 0.2, minSamples = 8) {
    this.thresholdMs = thresholdMs;
    this.alpha = alpha;
    this.minSamples = minSamples;
  }

  record(frameDeltaMs: number): boolean {
    if (this.tripped) return true;
    // Ignore idle gaps or tab switches (> 120ms)
    if (!Number.isFinite(frameDeltaMs) || frameDeltaMs <= 0 || frameDeltaMs > 120) {
      return false;
    }
    this.samples += 1;
    this.emaMs =
      this.samples === 1
        ? frameDeltaMs
        : this.emaMs * (1 - this.alpha) + frameDeltaMs * this.alpha;
    if (this.samples >= this.minSamples && this.emaMs > this.thresholdMs) {
      this.tripped = true;
      return true;
    }
    return false;
  }

  getAverageMs(): number {
    return this.emaMs;
  }

  isTripped(): boolean {
    return this.tripped;
  }

  reset(): void {
    this.emaMs = 0;
    this.samples = 0;
    this.tripped = false;
  }
}
