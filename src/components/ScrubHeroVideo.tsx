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
const FALLBACK_DURATION_SEC = 4;

/**
 * Finger-controlled All-Intra MP4 Blob cutscene stage for Cena 1 (01 · Smartphones).
 * - Fetches the compact All-Intra H.264 MP4 (-g 1 -bf 0, ~830 KB) once into memory as a Blob URL.
 * - Eliminates network range requests and keyframe backtracking during bidirectional scrubs.
 * - Uses `touch-action: pan-y` so vertical scroll flows natively to "Quem somos" while horizontal
 *   pointer drag directly rotates/scrubs the real cutscene frame-by-frame with light inertia.
 * - Zero autoplay, zero loop, zero React re-renders during scrubbing.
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
  const [sourceKind, setSourceKind] = useState<'blob' | 'fallback'>('fallback');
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
    let isBlobAttached = false;
    let isRevealed = false;
    let durationSec = FALLBACK_DURATION_SEC;

    // Scrubbing physics state (imperative — zero setState per frame)
    let targetProgress = 0;
    let currentProgress = 0;
    let velocity = 0;
    let isDragging = false;
    let activePointerId: number | null = null;
    let dragStartX = 0;
    let dragOriginProgress = 0;
    let lastMoveX = 0;
    let lastMoveTime = 0;
    let lastTickTime = performance.now();
    let lastAppliedTime = -1;
    let pendingSeekTime: number | null = null;

    const writeTelemetry = (progress: number, timeSec: number, dragging: boolean) => {
      container.dataset.scrubProgress = progress.toFixed(3);
      container.dataset.scrubTime = timeSec.toFixed(3);
      container.dataset.scrubDragging = dragging ? 'true' : 'false';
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
      // Keep tiny margin below exact duration so the final frame always decodes crisply
      const maxT = Math.max(0.001, dur - 0.02);
      const minT = 0.001;
      return minT + Math.max(0, Math.min(1, progress)) * (maxT - minT);
    };

    const issueSeek = (timeSec: number, force = false) => {
      if (!isVideoReady || video.readyState < 1) {
        pendingSeekTime = timeSec;
        return;
      }
      if (video.seeking) {
        pendingSeekTime = timeSec;
        return;
      }
      if (!force && lastAppliedTime >= 0 && Math.abs(timeSec - lastAppliedTime) < MIN_SEEK_DELTA_SEC) {
        return;
      }
      pendingSeekTime = null;
      lastAppliedTime = timeSec;
      try {
        video.currentTime = timeSec;
      } catch {
        // Ignore transient seek errors if media is tearing down
      }
    };

    const revealVideoOncePainted = () => {
      if (disposed || isRevealed) return;
      isRevealed = true;
      updateStatus('active');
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
        // Gentle exponential damping for crisp physical stop
        velocity *= Math.pow(0.04, dt);
        if (targetProgress <= 0 || targetProgress >= 1) {
          velocity = 0;
        }
        if (Math.abs(velocity) <= 0.002) {
          velocity = 0;
        }
      }

      const followRate = isDragging ? 26 : 16;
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

    const onLoadedMetadata = () => {
      if (disposed) return;
      resolveSafeDuration();
      video.pause();
    };

    const onLoadedData = () => {
      if (disposed || !isBlobAttached) return;
      isVideoReady = true;
      video.pause();
      const targetTime = pendingSeekTime ?? clampSeekTime(currentProgress);
      issueSeek(targetTime, true);
      // Safety fallback reveal if browser already sits on exact frame and omits seeked
      if (!isRevealed && Math.abs(video.currentTime - targetTime) < 0.03) {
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
          try {
            video.currentTime = next;
          } catch {
            // Ignore seek failure during teardown
          }
        }
      }
    };

    const onVideoError = () => {
      if (disposed || !isBlobAttached) return;
      setSourceKind('fallback');
      updateStatus('fallback');
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      isDragging = true;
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
      if (!isDragging || activePointerId !== e.pointerId) return;
      const rect = container.getBoundingClientRect();
      // One comfortable thumb sweep (~65% of screen width) rotates the full cutscene
      const span = Math.max(180, rect.width * 0.65);
      const nextTarget = Math.max(0, Math.min(1, dragOriginProgress + (e.clientX - dragStartX) / span));

      const now = performance.now();
      const dtSec = Math.max(0.008, (now - lastMoveTime) / 1000);
      const instantVelocity = (e.clientX - lastMoveX) / span / dtSec;
      velocity = velocity * 0.45 + instantVelocity * 0.55;
      velocity = Math.max(-2.4, Math.min(2.4, velocity));

      lastMoveX = e.clientX;
      lastMoveTime = now;
      targetProgress = nextTarget;
      wakeLoop();
    };

    const endDrag = (e: PointerEvent) => {
      if (activePointerId !== e.pointerId) return;
      isDragging = false;
      activePointerId = null;

      // Drop stale velocity if finger paused before lifting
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

    video.addEventListener('loadedmetadata', onLoadedMetadata);
    video.addEventListener('loadeddata', onLoadedData);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onVideoError);
    container.addEventListener('pointerdown', onPointerDown);
    container.addEventListener('pointermove', onPointerMove);
    container.addEventListener('pointerup', endDrag);
    container.addEventListener('pointercancel', endDrag);
    document.addEventListener('visibilitychange', onVisibilityChange);

    writeTelemetry(0, 0.001, false);
    setStatus('loading');

    fetch(videoSrc, { signal: abortController.signal })
      .then((res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} loading scrub MP4`);
        }
        return res.blob();
      })
      .then((blob) => {
        if (disposed) return;
        objectUrl = URL.createObjectURL(blob);
        isBlobAttached = true;
        setSourceKind('blob');
        video.muted = true;
        video.defaultMuted = true;
        video.src = objectUrl;
        video.load();
      })
      .catch((err) => {
        if (disposed || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        setSourceKind('fallback');
        updateStatus('fallback');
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
      container.removeEventListener('pointerdown', onPointerDown);
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerup', endDrag);
      container.removeEventListener('pointercancel', endDrag);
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
      style={{ touchAction: 'pan-y' }}
      className={`relative overflow-hidden bg-[#0D0E10] cursor-grab active:cursor-grabbing ${className}`}
    >
      {/* Permanent crisp WebP poster (pixel-matched to frame 0 of the All-Intra MP4) */}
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

      {/* Finger-scrubbed All-Intra MP4 Blob layer — zero autoplay, zero loop */}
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
