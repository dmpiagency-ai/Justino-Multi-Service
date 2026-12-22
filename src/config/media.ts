export interface MediaEnvInput {
  VITE_MEDIA_BASE_URL?: string;
  NEXT_PUBLIC_MEDIA_BASE_URL?: string;
  MEDIA_BASE_URL?: string;
}

export const OPTIMIZED_FRAME_BOUNDS = {
  min: 45,
  defaultMax: 60,
} as const;

/**
 * Resolves the external CDN / Cloudflare R2 media prefix (e.g. `https://media.justino.mz`)
 * from environment configuration, returning `""` when serving assets locally from `/frames/*`.
 */
export function resolveMediaBaseUrl(env?: MediaEnvInput): string {
  const raw =
    env?.VITE_MEDIA_BASE_URL ??
    env?.NEXT_PUBLIC_MEDIA_BASE_URL ??
    env?.MEDIA_BASE_URL ??
    '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('/')) {
    return trimmed;
  }
  return '';
}

function readRuntimeMediaEnv(): MediaEnvInput {
  const importMetaEnv =
    typeof import.meta !== 'undefined'
      ? (import.meta as { env?: Record<string, string | undefined> }).env
      : undefined;

  if (importMetaEnv) {
    return {
      VITE_MEDIA_BASE_URL: importMetaEnv.VITE_MEDIA_BASE_URL,
      NEXT_PUBLIC_MEDIA_BASE_URL: importMetaEnv.NEXT_PUBLIC_MEDIA_BASE_URL,
      MEDIA_BASE_URL: importMetaEnv.MEDIA_BASE_URL,
    };
  }

  if (typeof process !== 'undefined' && process.env) {
    return {
      VITE_MEDIA_BASE_URL: process.env.VITE_MEDIA_BASE_URL,
      NEXT_PUBLIC_MEDIA_BASE_URL: process.env.NEXT_PUBLIC_MEDIA_BASE_URL,
      MEDIA_BASE_URL: process.env.MEDIA_BASE_URL,
    };
  }

  return {};
}

/**
 * Global media CDN prefix. Empty string `""` resolves relative to local `public/` (`/frames/*`, `/videos/*`).
 * Set `VITE_MEDIA_BASE_URL` at build time to offload scrollytelling frames/videos to Cloudflare R2 or CDN.
 */
export const MEDIA_BASE_URL: string = resolveMediaBaseUrl(readRuntimeMediaEnv());

/**
 * Prefixes `/frames/*` or `/videos/*` paths with `baseUrl` (defaulting to `MEDIA_BASE_URL`)
 * without altering already-qualified `http(s)://`, `data:`, or `blob:` URLs.
 */
export function resolveMediaAssetUrl(assetPath: string, baseUrl = MEDIA_BASE_URL): string {
  const cleanPath = assetPath.trim();
  if (!cleanPath) return '';
  if (/^(https?:\/\/|data:|blob:)/i.test(cleanPath)) {
    return cleanPath;
  }
  const normalizedPath = `/${cleanPath.replace(/^\/+/, '')}`;
  const cleanBase = baseUrl.trim().replace(/\/+$/, '');
  return cleanBase ? `${cleanBase}${normalizedPath}` : normalizedPath;
}

/**
 * Computes the runtime frame budget for a chapter so high-FPS source sequences (e.g. 150–180 frames)
 * cleanly clamp down to the configured optimized range (e.g. 45–60 frames) while also supporting
 * regenerated manifests with fewer frames.
 */
export function resolveEffectiveFrameCount(
  manifestFrameCount: number,
  targetFrames?: number
): number {
  if (!Number.isFinite(manifestFrameCount) || manifestFrameCount <= 0) {
    return 0;
  }
  const available = Math.floor(manifestFrameCount);
  if (
    typeof targetFrames === 'number' &&
    Number.isFinite(targetFrames) &&
    targetFrames > 0
  ) {
    return Math.min(available, Math.max(1, Math.floor(targetFrames)));
  }
  return available;
}

/**
 * Maps a logical frame index `[0..effectiveCount - 1]` evenly onto `[0..sourceCount - 1]`,
 * ensuring Frame 0 always resolves to `0` (`frame_001.webp`) and the final frame always reaches
 * `sourceCount - 1` even when down-sampling a longer sequence.
 */
export function mapLogicalToSourceFrameIndex(
  logicalIndex: number,
  effectiveCount: number,
  sourceCount: number
): number {
  if (sourceCount <= 1 || effectiveCount <= 1) return 0;
  const clampedLogical = Math.max(0, Math.min(effectiveCount - 1, Math.floor(logicalIndex)));
  if (sourceCount <= effectiveCount) {
    return Math.min(sourceCount - 1, clampedLogical);
  }
  return Math.round((clampedLogical / (effectiveCount - 1)) * (sourceCount - 1));
}
