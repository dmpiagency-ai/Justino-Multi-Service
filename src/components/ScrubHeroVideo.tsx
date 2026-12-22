import { useEffect, useRef, useState } from 'react';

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
}

const MIN_SEEK_DELTA_SEC = 1 / 48; // half a 24fps frame
const SEEK_WATCHDOG_MS = 220;
const FALLBACK_DURATION_SEC = 4;

/**
 * Mobile-hardened finger- & scroll-controlled video cutscene stage for Cena 1 (01 · Smartphones).
 * - Uses 720×1280 Main@L3.1 GOP-2 MP4 (`-g 2 -bf 0 -crf 23 +faststart`) for crisp quality & fast seeks.
 * - Loads into an explicit `video/mp4` Blob URL (avoiding iOS Safari empty-MIME blob stalls) with
 *   automatic fallback to direct HTTP Range (`206`) streaming if Blob fetch fails or exceeds budget.
 * - Silently unlocks the mobile hardware decoder (`play()` -> `pause()`) on load and first gesture.
 * - Handles real touch events with axis locking:
 *   - Vertical drag: zero `preventDefault()`, scrolls natively to "Quem somos" while gently scrubbing.
 *   - Horizontal drag: isolates gesture from the outer `snap-x` rail so iOS Safari & Android Chrome
 *     scrub the real cutscene smoothly frame-by-frame with light inertia.
 * - Zero React re-renders per frame; zero autoplay loop.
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
}: ScrubHeroVideoProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [status, setStatus] = useState<'loading' | 'active' | 'fallback'>('loading');
  const [sourceKind, setSourceKind] = useState<'blob' | 'direct' | 'fallback'>('fallback');
  const [imageFailed, setImageFailed] = useState(false);

  const onProgressChangeRef = useRef(onProgressChange);
  onProgressChangeRef.current = onProgressChange;
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  const updateStatus = (next: 'loading' | 'active' | 'fallback') => {
    setStatus(next);
    onStatusChangeRef.current?.(next);
  };

  useEffect(() => {
    const container = containerRef.current;
    const video = videoRef.current;

    if (reducedMotion || saveData) {
      setSourceKind('fallback');
      updateStatus('fallback');
      return;
    }

    if (!container || !video) return;

    let disposed = false;
    let objectUrl: string | null = null;
    let abortController: AbortController | null = new AbortController();
    let rafId = 0;
    let isInView = true;
    let isTabHidden = typeof document !== 'undefined' ? document.hidden : false;
    let isVideoReady = false;
    let isMediaAttached = false;
    let isUsingBlob = false;
    let isRevealed = false;
    let isDecoderUnlocked = false;
    let unlockInFlight = false;
    let durationSec = FALLBACK_DURATION_SEC;

    // Scrubbing physics state (imperative — zero setState per frame)
    let targetProgress = 0;
    let currentProgress = 0;
    let velocity = 0;
    let hasManualHorizontalScrub = false;
    let activeInputMode: 'idle' | 'scroll' | 'drag' = 'idle';

    // Pointer / touch tracking
    let isDragging = false;
    let activePointerId: number | null = null;
    let touchId: number | null = null;
    let touchAxis: 'none' | 'x' | 'y' = 'none';
    let dragStartX = 0;
    let dragStartY = 0;
    let dragOriginProgress = 0;
    let lastMoveX = 0;
    let lastMoveTime = 0;

    // Seek scheduling & watchdog
    let lastTickTime = performance.now();
    let lastAppliedTime = -1;
    let lastSeekIssuedAt = 0;
    let pendingSeekTime: number | null = null;

    const writeTelemetry = (progress: number, timeSec: number, dragging: boolean) => {
      container.dataset.scrubProgress = progress.toFixed(3);
      container.dataset.scrubTime = timeSec.toFixed(3);
      container.dataset.scrubDragging = dragging ? 'true' : 'false';
      container.dataset.scrubUnlocked = isDecoderUnlocked ? 'true' : 'false';
      container.dataset.scrubInput = activeInputMode;
      onProgressChangeRef.current?.(progress);
    };

    const resolveSafeDuration = () => {
      const raw = video.duration;
      if (Number.isFinite(raw) && raw > 0.25) {
        durationSec = raw;
      } else {
        durationSec = FALLBACK_DURATION_SEC;
      }
      container.dataset.scrubDuration = durationSec.toFixed(3);
      return durationSec;
    };

    const clampSeekTime = (progress: number) => {
      const dur = resolveSafeDuration();
      const maxT = Math.max(0.001, dur - 0.02);
      const minT = 0.001;
      return minT + Math.max(0, Math.min(1, progress)) * (maxT - minT);
    };

    const revealVideoOncePainted = () => {
      if (disposed || isRevealed) return;
      isRevealed = true;
      updateStatus('active');
    };

    const issueSeek = (timeSec: number, force = false) => {
      if (!isVideoReady || video.readyState < 1) {
        pendingSeekTime = timeSec;
        return;
      }

      const now = performance.now();
      // Guard against Android/iOS decoders leaving `seeking` true after a dropped event
      if (video.seeking && now - lastSeekIssuedAt < SEEK_WATCHDOG_MS) {
        pendingSeekTime = timeSec;
        return;
      }

      if (!force && lastAppliedTime >= 0 && Math.abs(timeSec - lastAppliedTime) < MIN_SEEK_DELTA_SEC) {
        return;
      }

      pendingSeekTime = null;
      lastAppliedTime = timeSec;
      lastSeekIssuedAt = now;
      try {
        video.currentTime = timeSec;
      } catch {
        // Ignore transient seek errors if media is tearing down
      }
    };

    /**
     * Silently primes the mobile hardware video decoder (critical on iOS Safari & some Android WebViews)
     * so subsequent `video.currentTime = X` seeks immediately decode and paint frames.
     */
    const unlockMobileDecoder = () => {
      if (disposed || isDecoderUnlocked || unlockInFlight || !isMediaAttached) return;
      unlockInFlight = true;
      video.muted = true;
      video.defaultMuted = true;
      video.playsInline = true;
      const p = video.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          unlockInFlight = false;
          if (disposed) return;
          isDecoderUnlocked = true;
          video.pause();
          container.dataset.scrubUnlocked = 'true';
          const desired = clampSeekTime(currentProgress);
          issueSeek(desired, true);
          revealVideoOncePainted();
        }).catch(() => {
          unlockInFlight = false;
          // Will retry automatically on first user gesture
        });
      } else {
        unlockInFlight = false;
        isDecoderUnlocked = true;
        video.pause();
        container.dataset.scrubUnlocked = 'true';
      }
    };

    const stopLoop = () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const tick = (now: number) => {
      rafId = 0;
      if (disposed || !isInView || isTabHidden) return;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTickTime) / 1000));
      lastTickTime = now;

      if (!isDragging && Math.abs(velocity) > 0.001) {
        targetProgress = Math.max(0, Math.min(1, targetProgress + velocity * dt));
        velocity *= Math.pow(0.04, dt);
        if (targetProgress <= 0 || targetProgress >= 1 || Math.abs(velocity) <= 0.002) {
          velocity = 0;
        }
      }

      const followRate = isDragging ? 28 : 16;
      const blend = 1 - Math.exp(-followRate * dt);
      currentProgress += (targetProgress - currentProgress) * blend;

      if (Math.abs(targetProgress - currentProgress) < 0.0005 && velocity === 0) {
        currentProgress = targetProgress;
      }

      const desiredTime = clampSeekTime(currentProgress);
      writeTelemetry(currentProgress, desiredTime, isDragging);
      issueSeek(desiredTime);

      const keepRunning =
        isDragging ||
        Math.abs(velocity) > 0.001 ||
        Math.abs(targetProgress - currentProgress) > 0.0005;

      if (keepRunning) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const wakeLoop = () => {
      if (disposed || !isInView || isTabHidden) return;
      if (rafId === 0) {
        lastTickTime = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const applyDirectStreamFallback = () => {
      if (disposed || !isUsingBlob) return;
      isUsingBlob = false;
      isVideoReady = false;
      isMediaAttached = true;
      setSourceKind('direct');
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
      video.muted = true;
      video.defaultMuted = true;
      video.setAttribute('webkit-playsinline', 'true');
      video.src = videoSrc;
      video.load();
    };

    const onLoadedMetadata = () => {
      if (disposed) return;
      resolveSafeDuration();
      video.pause();
    };

    const onLoadedData = () => {
      if (disposed || !isMediaAttached) return;
      isVideoReady = true;
      video.pause();
      unlockMobileDecoder();
      const targetTime = pendingSeekTime ?? clampSeekTime(currentProgress);
      issueSeek(targetTime, true);
      if (!isRevealed && Math.abs(video.currentTime - targetTime) < 0.05) {
        revealVideoOncePainted();
      }
    };

    const onSeeked = () => {
      if (disposed) return;
      revealVideoOncePainted();
      if (pendingSeekTime !== null) {
        const next = pendingSeekTime;
        pendingSeekTime = null;
        if (Math.abs(next - video.currentTime) >= MIN_SEEK_DELTA_SEC) {
          lastAppliedTime = next;
          lastSeekIssuedAt = performance.now();
          try {
            video.currentTime = next;
          } catch {
            // Ignore seek failure during teardown
          }
        }
      }
    };

    const onVideoError = () => {
      if (disposed || !isMediaAttached) return;
      if (isUsingBlob) {
        applyDirectStreamFallback();
        return;
      }
      setSourceKind('fallback');
      updateStatus('fallback');
    };

    // --- Touch events (real iOS Safari & Android Chrome inside outer snap-x rail) ---
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      touchId = t.identifier;
      touchAxis = 'none';
      dragStartX = t.clientX;
      dragStartY = t.clientY;
      dragOriginProgress = targetProgress;
      lastMoveX = t.clientX;
      lastMoveTime = performance.now();
      velocity = 0;
      unlockMobileDecoder();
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

      const dx = t.clientX - dragStartX;
      const dy = t.clientY - dragStartY;

      if (touchAxis === 'none') {
        if (Math.hypot(dx, dy) < 6) return;
        if (Math.abs(dy) > Math.abs(dx)) {
          // Pure vertical scroll: never preventDefault, let page scroll natively to "Quem somos"
          touchAxis = 'y';
          return;
        }
        touchAxis = 'x';
        hasManualHorizontalScrub = true;
        activeInputMode = 'drag';
        isDragging = true;
      }

      if (touchAxis !== 'x') return;

      // Isolate horizontal cutscene scrub from outer snap-x carousel
      e.stopPropagation();
      if (e.cancelable) {
        e.preventDefault();
      }

      const rect = container.getBoundingClientRect();
      const span = Math.max(180, rect.width * 0.65);
      const nextTarget = Math.max(0, Math.min(1, dragOriginProgress + dx / span));

      const now = performance.now();
      const dtSec = Math.max(0.008, (now - lastMoveTime) / 1000);
      const instantVelocity = (t.clientX - lastMoveX) / span / dtSec;
      velocity = Math.max(-2.4, Math.min(2.4, velocity * 0.45 + instantVelocity * 0.55));

      lastMoveX = t.clientX;
      lastMoveTime = now;
      targetProgress = nextTarget;
      writeTelemetry(currentProgress, clampSeekTime(currentProgress), true);
      wakeLoop();
    };

    const onTouchEndOrCancel = (e: TouchEvent) => {
      if (touchId === null) return;
      let stillDown = false;
      for (let i = 0; i < e.touches.length; i++) {
        if (e.touches[i].identifier === touchId) {
          stillDown = true;
          break;
        }
      }
      if (stillDown) return;

      const wasScrubbingX = touchAxis === 'x';
      touchId = null;
      touchAxis = 'none';

      if (wasScrubbingX) {
        isDragging = false;
        if (performance.now() - lastMoveTime > 90) {
          velocity = 0;
        }
        writeTelemetry(currentProgress, clampSeekTime(currentProgress), false);
        wakeLoop();
      }
    };

    // --- Mouse pointer events (desktop narrow preview & stylus) ---
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return; // handled by touch events above
      if (e.button !== 0) return;
      unlockMobileDecoder();
      isDragging = true;
      hasManualHorizontalScrub = true;
      activeInputMode = 'drag';
      activePointerId = e.pointerId;
      dragStartX = e.clientX;
      dragOriginProgress = targetProgress;
      lastMoveX = e.clientX;
      lastMoveTime = performance.now();
      velocity = 0;

      try {
        container.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if capture unsupported
      }
      writeTelemetry(currentProgress, clampSeekTime(currentProgress), true);
      wakeLoop();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || !isDragging || activePointerId !== e.pointerId) return;
      const rect = container.getBoundingClientRect();
      const span = Math.max(180, rect.width * 0.65);
      const nextTarget = Math.max(0, Math.min(1, dragOriginProgress + (e.clientX - dragStartX) / span));

      const now = performance.now();
      const dtSec = Math.max(0.008, (now - lastMoveTime) / 1000);
      const instantVelocity = (e.clientX - lastMoveX) / span / dtSec;
      velocity = Math.max(-2.4, Math.min(2.4, velocity * 0.45 + instantVelocity * 0.55));

      lastMoveX = e.clientX;
      lastMoveTime = now;
      targetProgress = nextTarget;
      wakeLoop();
    };

    const endPointerDrag = (e: PointerEvent) => {
      if (e.pointerType === 'touch' || activePointerId !== e.pointerId) return;
      isDragging = false;
      activePointerId = null;

      if (performance.now() - lastMoveTime > 90) {
        velocity = 0;
      }

      try {
        if (container.hasPointerCapture(e.pointerId)) {
          container.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore already released capture
      }
      writeTelemetry(currentProgress, clampSeekTime(currentProgress), false);
      wakeLoop();
    };

    // --- Passive vertical scroll scrub (before user drags horizontally) ---
    const onWindowScroll = () => {
      if (hasManualHorizontalScrub || isDragging) return;
      const vh = window.innerHeight || 844;
      const scrollProgress = Math.max(0, Math.min(1, window.scrollY / (vh * 0.72)));
      if (scrollProgress > 0.002) {
        activeInputMode = 'scroll';
      } else if (activeInputMode === 'scroll') {
        activeInputMode = 'idle';
      }
      targetProgress = scrollProgress;
      velocity = 0;
      wakeLoop();
    };

    const onVisibilityChange = () => {
      isTabHidden = document.hidden;
      if (isTabHidden) {
        stopLoop();
      } else {
        wakeLoop();
      }
    };

    const intersectionObserver =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            ([entry]) => {
              isInView = Boolean(entry?.isIntersecting);
              if (isInView) {
                wakeLoop();
              } else {
                stopLoop();
              }
            },
            { threshold: 0.05 }
          )
        : null;
    intersectionObserver?.observe(container);

    video.setAttribute('webkit-playsinline', 'true');
    video.addEventListener('loadedmetadata', onLoadedMetadata);
    video.addEventListener('loadeddata', onLoadedData);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onVideoError);
    container.addEventListener('touchstart', onTouchStart, { passive: true });
    container.addEventListener('touchmove', onTouchMove, { passive: false });
    container.addEventListener('touchend', onTouchEndOrCancel, { passive: true });
    container.addEventListener('touchcancel', onTouchEndOrCancel, { passive: true });
    container.addEventListener('pointerdown', onPointerDown);
    container.addEventListener('pointermove', onPointerMove);
    container.addEventListener('pointerup', endPointerDrag);
    container.addEventListener('pointercancel', endPointerDrag);
    window.addEventListener('scroll', onWindowScroll, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);

    writeTelemetry(0, 0.001, false);
    setStatus('loading');
    onWindowScroll();

    // Fetch once into an explicit `video/mp4` Blob URL for zero-latency RAM seeks,
    // with seamless fallback to direct HTTP 206 Range streaming if Blob fetch fails.
    fetch(videoSrc, { signal: abortController.signal })
      .then((res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} loading scrub MP4`);
        }
        return res.arrayBuffer();
      })
      .then((buf) => {
        if (disposed) return;
        const mp4Blob = new Blob([buf], { type: 'video/mp4' });
        objectUrl = URL.createObjectURL(mp4Blob);
        isUsingBlob = true;
        isMediaAttached = true;
        setSourceKind('blob');
        video.muted = true;
        video.defaultMuted = true;
        video.setAttribute('webkit-playsinline', 'true');
        video.src = objectUrl;
        video.load();
      })
      .catch((err) => {
        if (disposed || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        // Fallback directly to HTTP Range streaming (206 Accept-Ranges: bytes)
        isUsingBlob = true;
        applyDirectStreamFallback();
      });

    return () => {
      disposed = true;
      stopLoop();
      abortController?.abort();
      abortController = null;
      intersectionObserver?.disconnect();
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      video.removeEventListener('loadeddata', onLoadedData);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onVideoError);
      container.removeEventListener('touchstart', onTouchStart);
      container.removeEventListener('touchmove', onTouchMove);
      container.removeEventListener('touchend', onTouchEndOrCancel);
      container.removeEventListener('touchcancel', onTouchEndOrCancel);
      container.removeEventListener('pointerdown', onPointerDown);
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerup', endPointerDrag);
      container.removeEventListener('pointercancel', endPointerDrag);
      window.removeEventListener('scroll', onWindowScroll);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      video.pause();
      video.removeAttribute('src');
      video.load();
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
    };
  }, [reducedMotion, saveData, videoSrc]);

  return (
    <div
      ref={containerRef}
      data-testid="scrub-hero-video"
      data-scrub-status={status}
      data-scrub-source={sourceKind}
      data-scrub-progress="0.000"
      data-scrub-time="0.001"
      data-scrub-dragging="false"
      data-scrub-unlocked="false"
      data-scrub-input="idle"
      style={{ touchAction: 'pan-y' }}
      className={`relative overflow-hidden bg-[#0D0E10] cursor-grab active:cursor-grabbing ${className}`}
    >
      {/* Permanent crisp WebP poster (pixel-matched to frame 0 of the 720p GOP-2 MP4) */}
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

      {/* Mobile-hardened 720p GOP-2 MP4 Blob cutscene layer — zero autoplay loop */}
      {!reducedMotion && !saveData ? (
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
          className={`absolute inset-0 w-full h-full object-cover ${objectPositionClass} pointer-events-none select-none transition-opacity duration-200 ease-out ${
            status === 'active' ? 'opacity-100' : 'opacity-0'
          }`}
        />
      ) : null}
    </div>
  );
}
