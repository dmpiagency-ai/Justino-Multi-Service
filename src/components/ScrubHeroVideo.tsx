import { useEffect, useMemo, useRef, useState } from 'react';

export interface ScrubHeroVideoProps {
  videoSrc: string;
  posterSrc: string;
  alt: string;
  objectPositionClass?: string;
  className?: string;
  reducedMotion?: boolean;
  saveData?: boolean;
  onProgressChange?: (progress: number) => void;
  onStatusChange?: (status: 'loading' | 'active' | 'fallback') => void;
  onDiagChange?: (line1: string, line2: string, line3: string) => void;
}

const MIN_SEEK_DELTA_SEC = 1 / 48; // half a 24fps frame
const SEEK_WATCHDOG_MS = 220;
const FALLBACK_DURATION_SEC = 4;

/**
 * Mobile-hardened finger-controlled video stage for Cena 1 (01 · Smartphones).
 * - Uses direct HTTP `/videos/01-smartphones-scrub.mp4` (`206 Partial Content` + `Accept-Ranges: bytes`)
 *   by default; `?blob=1` opts into Blob mode strictly for testing.
 * - Uses native `touchstart` / `touchmove` (`{ passive: false }`) / `touchend` / `touchcancel`
 *   so horizontal drags (`axis = 'x'`) stop both vertical scroll and outer `snap-x` carousel,
 *   while vertical drags (`axis = 'y'`) pass straight through to "Quem somos".
 * - Synchronously primes (`play()` -> `pause()`) inside the first user gesture for iOS/Android decoders.
 * - Shows `<video>` immediately once `readyState >= 1` (`loadedmetadata` / `loadeddata`).
 * - Never resets `currentTime` to `0` on release/cancel.
 * - `saveData` and `prefers-reduced-motion` do NOT disable manual drag (logged in diagnostic badge).
 */
export function ScrubHeroVideo({
  videoSrc,
  posterSrc,
  alt,
  objectPositionClass = 'object-[50%_46%]',
  className = '',
  reducedMotion = false,
  saveData = false,
  onProgressChange,
  onStatusChange,
  onDiagChange,
}: ScrubHeroVideoProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const useBlobMode = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('blob') === '1';
  }, []);

  const [status, setStatus] = useState<'loading' | 'active' | 'fallback'>('loading');
  const [imageFailed, setImageFailed] = useState(false);

  const onProgressChangeRef = useRef(onProgressChange);
  onProgressChangeRef.current = onProgressChange;
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;
  const onDiagChangeRef = useRef(onDiagChange);
  onDiagChangeRef.current = onDiagChange;
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  const saveDataRef = useRef(saveData);
  saveDataRef.current = saveData;

  const updateStatus = (next: 'loading' | 'active' | 'fallback') => {
    setStatus(next);
    onStatusChangeRef.current?.(next);
  };

  useEffect(() => {
    const container = containerRef.current;
    const video = videoRef.current;
    if (!container || !video) return;

    let disposed = false;
    let objectUrl: string | null = null;
    let abortController: AbortController | null = null;
    let durationSec = FALLBACK_DURATION_SEC;
    let isRevealed = false;
    let primed = false;
    let pendingSeekTime: number | null = null;
    let lastAppliedTime = -1;
    let lastSeekIssuedAt = 0;

    // Touch / pointer gesture state
    let touchId: number | null = null;
    let axis: '-' | 'x' | 'y' = '-';
    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let lastDx = 0;
    let cancels = 0;
    let mouseDragging = false;
    let activePointerId: number | null = null;

    const srcTag = useBlobMode ? 'blob' : 'http';

    const resolveSafeDuration = () => {
      const raw = video.duration;
      if (Number.isFinite(raw) && raw > 0.25) {
        durationSec = raw;
      } else {
        durationSec = FALLBACK_DURATION_SEC;
      }
      return durationSec;
    };

    const clampTime = (t: number) => {
      const dur = resolveSafeDuration();
      const maxT = Math.max(0.001, dur - 0.02);
      return Math.max(0.001, Math.min(maxT, t));
    };

    const emitTelemetry = () => {
      const dur = resolveSafeDuration();
      const cur = Number.isFinite(video.currentTime) ? video.currentTime : 0;
      const errCode = video.error ? String(video.error.code) : 'ok';
      const rs = video.readyState;
      const seekFlag = video.seeking ? '1' : '0';
      const primedFlag = primed ? '1' : '0';
      const sdFlag = saveDataRef.current ? '1' : '0';
      const rmFlag = reducedMotionRef.current ? '1' : '0';

      container.dataset.scrubSource = srcTag;
      container.dataset.scrubReadyState = String(rs);
      container.dataset.scrubError = errCode;
      container.dataset.scrubTime = cur.toFixed(3);
      container.dataset.scrubDuration = dur.toFixed(3);
      container.dataset.scrubSeeking = seekFlag;
      container.dataset.scrubPrimed = primedFlag;
      container.dataset.scrubAxis = axis;
      container.dataset.scrubDx = String(Math.round(lastDx));
      container.dataset.scrubCancels = String(cancels);
      container.dataset.scrubProgress = (dur > 0 ? Math.max(0, Math.min(1, cur / dur)) : 0).toFixed(3);

      onProgressChangeRef.current?.(dur > 0 ? Math.max(0, Math.min(1, cur / dur)) : 0);
      onDiagChangeRef.current?.(
        `src:${srcTag} rs:${rs} err:${errCode} sd:${sdFlag} rm:${rmFlag}`,
        `t:${cur.toFixed(2)}/${dur.toFixed(2)} seek:${seekFlag}`,
        `primed:${primedFlag} axis:${axis} dx:${Math.round(lastDx)}px cancels:${cancels}`
      );
    };

    const revealIfReady = () => {
      if (disposed || isRevealed) return;
      if (video.readyState >= 1) {
        isRevealed = true;
        updateStatus('active');
      }
    };

    const applySeek = (targetTime: number, force = false) => {
      const clamped = clampTime(targetTime);
      if (video.readyState < 1) {
        pendingSeekTime = clamped;
        emitTelemetry();
        return;
      }

      const now = performance.now();
      if (video.seeking && now - lastSeekIssuedAt < SEEK_WATCHDOG_MS) {
        pendingSeekTime = clamped;
        emitTelemetry();
        return;
      }

      if (!force && lastAppliedTime >= 0 && Math.abs(clamped - lastAppliedTime) < MIN_SEEK_DELTA_SEC) {
        emitTelemetry();
        return;
      }

      pendingSeekTime = null;
      lastAppliedTime = clamped;
      lastSeekIssuedAt = now;
      try {
        video.currentTime = clamped;
      } catch {
        // Ignore transient seek errors if media is tearing down
      }
      emitTelemetry();
    };

    /**
     * Synchronous mobile decoder unlock inside the very first user gesture.
     * Plays silently then pauses immediately and applies any queued seek time.
     */
    const primeInGesture = () => {
      if (primed || disposed) return;
      video.muted = true;
      video.defaultMuted = true;
      video.playsInline = true;
      video.setAttribute('webkit-playsinline', 'true');
      const p = video.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          if (disposed) return;
          primed = true;
          video.pause();
          if (pendingSeekTime !== null) {
            const next = pendingSeekTime;
            pendingSeekTime = null;
            applySeek(next, true);
          } else {
            emitTelemetry();
          }
        }).catch(() => {
          emitTelemetry();
        });
      } else {
        primed = true;
        video.pause();
        emitTelemetry();
      }
    };

    const onLoadedMetadata = () => {
      if (disposed) return;
      resolveSafeDuration();
      video.pause();
      revealIfReady();
      if (pendingSeekTime !== null) {
        const next = pendingSeekTime;
        pendingSeekTime = null;
        applySeek(next, true);
      } else {
        emitTelemetry();
      }
    };

    const onLoadedData = () => {
      if (disposed) return;
      video.pause();
      revealIfReady();
      emitTelemetry();
    };

    const onSeeked = () => {
      if (disposed) return;
      if (pendingSeekTime !== null) {
        const next = pendingSeekTime;
        pendingSeekTime = null;
        if (Math.abs(next - video.currentTime) >= MIN_SEEK_DELTA_SEC) {
          applySeek(next, true);
          return;
        }
      }
      emitTelemetry();
    };

    const onSeeking = () => {
      if (disposed) return;
      emitTelemetry();
    };

    const onError = () => {
      if (disposed) return;
      updateStatus('fallback');
      emitTelemetry();
    };

    // --- Native Touch Listeners (passive: false ONLY on touchmove) ---
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      touchId = t.identifier;
      startX = t.clientX;
      startY = t.clientY;
      startTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
      axis = '-';
      lastDx = 0;

      // Synchronous unlock inside the first user gesture
      primeInGesture();
      emitTelemetry();
    };

    const onTouchMove = (e: TouchEvent) => {
      if (touchId === null) return;
      let t: Touch | null = null;
      for (let i = 0; i < e.touches.length; i++) {
        if (e.touches[i].identifier === touchId) {
          t = e.touches[i];
          break;
        }
      }
      if (!t) return;

      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      lastDx = dx;

      if (axis === '-') {
        if (Math.abs(dx) > 5 && Math.abs(dx) > Math.abs(dy) * 0.9) {
          axis = 'x';
        } else if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx) * 1.3) {
          axis = 'y';
        } else {
          emitTelemetry();
          return;
        }
      }

      if (axis === 'y') {
        // Vertical scroll: never preventDefault — let user scroll straight to Quem somos
        emitTelemetry();
        return;
      }

      // axis === 'x': block BOTH vertical page scroll AND outer horizontal snap carousel
      if (e.cancelable) {
        e.preventDefault();
      }
      e.stopPropagation();

      const rect = container.getBoundingClientRect();
      const width = Math.max(180, rect.width);
      const dur = resolveSafeDuration();
      const targetTime = startTime + (dx / width) * dur;
      applySeek(targetTime);
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (touchId === null) return;
      let stillDown = false;
      for (let i = 0; i < e.touches.length; i++) {
        if (e.touches[i].identifier === touchId) {
          stillDown = true;
          break;
        }
      }
      if (stillDown) return;
      // Never reset currentTime to 0 — keep exact frame where finger stopped
      touchId = null;
      axis = '-';
      emitTelemetry();
    };

    const onTouchCancel = () => {
      cancels += 1;
      touchId = null;
      axis = '-';
      emitTelemetry();
    };

    // --- Mouse pointer support (desktop narrow preview testing) ---
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || e.button !== 0) return;
      primeInGesture();
      mouseDragging = true;
      activePointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      startTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
      axis = 'x';
      lastDx = 0;
      try {
        container.setPointerCapture(e.pointerId);
      } catch {
        // Ignore unsupported capture
      }
      emitTelemetry();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || !mouseDragging || activePointerId !== e.pointerId) return;
      const dx = e.clientX - startX;
      lastDx = dx;
      const rect = container.getBoundingClientRect();
      const width = Math.max(180, rect.width);
      const dur = resolveSafeDuration();
      const targetTime = startTime + (dx / width) * dur;
      applySeek(targetTime);
    };

    const onPointerEnd = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || activePointerId !== e.pointerId) return;
      mouseDragging = false;
      activePointerId = null;
      axis = '-';
      try {
        if (container.hasPointerCapture(e.pointerId)) {
          container.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore already released capture
      }
      emitTelemetry();
    };

    // Configure video element directly for instant mobile playback/seek readiness
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.loop = false;
    video.autoplay = false;
    video.setAttribute('webkit-playsinline', 'true');
    video.setAttribute('playsinline', '');
    video.setAttribute('preload', 'auto');

    video.addEventListener('loadedmetadata', onLoadedMetadata);
    video.addEventListener('loadeddata', onLoadedData);
    video.addEventListener('seeking', onSeeking);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onError);

    container.addEventListener('touchstart', onTouchStart, { passive: true });
    container.addEventListener('touchmove', onTouchMove, { passive: false });
    container.addEventListener('touchend', onTouchEnd, { passive: true });
    container.addEventListener('touchcancel', onTouchCancel, { passive: true });
    container.addEventListener('pointerdown', onPointerDown);
    container.addEventListener('pointermove', onPointerMove);
    container.addEventListener('pointerup', onPointerEnd);
    container.addEventListener('pointercancel', onPointerEnd);

    setStatus('loading');
    emitTelemetry();

    if (useBlobMode) {
      abortController = new AbortController();
      fetch(videoSrc, { signal: abortController.signal })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.arrayBuffer();
        })
        .then((buf) => {
          if (disposed) return;
          const blob = new Blob([buf], { type: 'video/mp4' });
          objectUrl = URL.createObjectURL(blob);
          video.src = objectUrl;
          video.load();
          emitTelemetry();
        })
        .catch((err) => {
          if (disposed || (err instanceof DOMException && err.name === 'AbortError')) return;
          updateStatus('fallback');
          emitTelemetry();
        });
    } else {
      // Default: direct HTTP with Accept-Ranges: bytes / 206 Partial Content
      video.src = videoSrc;
      video.load();
      emitTelemetry();
    }

    // Periodic lightweight sync while loaded so badge updates if browser updates error/readyState
    const diagTimer = window.setInterval(() => {
      if (disposed) return;
      if (video.readyState >= 1 && !isRevealed) {
        revealIfReady();
      }
      emitTelemetry();
    }, 350);

    return () => {
      disposed = true;
      window.clearInterval(diagTimer);
      abortController?.abort();
      abortController = null;
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      video.removeEventListener('loadeddata', onLoadedData);
      video.removeEventListener('seeking', onSeeking);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      container.removeEventListener('touchstart', onTouchStart);
      container.removeEventListener('touchmove', onTouchMove);
      container.removeEventListener('touchend', onTouchEnd);
      container.removeEventListener('touchcancel', onTouchCancel);
      container.removeEventListener('pointerdown', onPointerDown);
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerup', onPointerEnd);
      container.removeEventListener('pointercancel', onPointerEnd);
      video.pause();
      video.removeAttribute('src');
      video.load();
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
    };
  }, [useBlobMode, videoSrc]);

  return (
    <div
      ref={containerRef}
      data-testid="scrub-hero-video"
      data-scrub-status={status}
      data-scrub-source={useBlobMode ? 'blob' : 'http'}
      data-scrub-ready-state="0"
      data-scrub-error="ok"
      data-scrub-time="0.000"
      data-scrub-duration="4.000"
      data-scrub-seeking="0"
      data-scrub-primed="0"
      data-scrub-axis="-"
      data-scrub-dx="0"
      data-scrub-cancels="0"
      data-scrub-progress="0.000"
      className={`relative overflow-hidden bg-[#0D0E10] cursor-grab active:cursor-grabbing ${className}`}
    >
      {/* Permanent crisp WebP poster underneath (matches frame 0 seamlessly) */}
      {!imageFailed ? (
        <img
          src={posterSrc}
          alt={alt}
          referrerPolicy="no-referrer"
          decoding="async"
          loading="eager"
          fetchPriority="high"
          draggable={false}
          onError={() => setImageFailed(true)}
          className={`absolute inset-0 w-full h-full object-cover ${objectPositionClass} pointer-events-none select-none`}
        />
      ) : (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[radial-gradient(ellipse_75%_55%_at_50%_42%,#1E2026_0%,#0D0E10_76%)]"
        />
      )}

      {/* Direct HTTP (or ?blob=1) 720p GOP-2 scrub video — visible immediately when readyState >= 1 */}
      <video
        ref={videoRef}
        muted
        playsInline
        preload="auto"
        disablePictureInPicture
        disableRemotePlayback
        aria-hidden="true"
        data-testid="scrub-hero-video-el"
        data-video-ready={status === 'active' ? 'true' : 'false'}
        className={`absolute inset-0 w-full h-full object-cover ${objectPositionClass} pointer-events-none select-none transition-opacity duration-150 ease-out ${
          status === 'active' ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </div>
  );
}
