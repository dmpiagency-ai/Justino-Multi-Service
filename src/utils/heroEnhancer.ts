import type { MediaChapterId } from '../data/chapters';
import type { DeviceTier } from './deviceTier';

export interface HeroEnhancerParams {
  enabled: boolean;
  /** AMD FidelityFX CAS-inspired contrast-adaptive sharpening strength (0..0.85) */
  sharpness: number;
  /** Subtle shadow-protected filmic micro-contrast boost (0..0.25) */
  clarity: number;
  /** Gentle highlight-safe color vibrance (0..0.15) */
  vibrance: number;
}

export interface ResolveEnhancerOptions {
  isMobileViewport?: boolean;
  downgraded?: boolean;
  chapterId?: MediaChapterId;
}

const CHAPTER_TUNING: Record<
  MediaChapterId,
  { sharpnessDelta: number; clarityDelta: number; vibranceDelta: number }
> = {
  smartphones: { sharpnessDelta: 0.05, clarityDelta: 0.01, vibranceDelta: 0.0 },
  viaturas: { sharpnessDelta: 0.03, clarityDelta: 0.025, vibranceDelta: 0.01 },
  gaming: { sharpnessDelta: 0.02, clarityDelta: 0.01, vibranceDelta: 0.0 },
  'casa-tech': { sharpnessDelta: 0.05, clarityDelta: 0.015, vibranceDelta: 0.005 },
  imoveis: { sharpnessDelta: 0.03, clarityDelta: 0.02, vibranceDelta: 0.015 },
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Resolves adaptive GPU clarity & CAS sharpening parameters for the active device tier.
 * Automatically disables enhancement on 'lite' devices or after a runtime watchdog downgrade.
 */
export function resolveHeroEnhancerParams(
  tier: DeviceTier,
  options: ResolveEnhancerOptions = {}
): HeroEnhancerParams {
  if (tier === 'lite' || options.downgraded) {
    return {
      enabled: false,
      sharpness: 0,
      clarity: 0,
      vibrance: 0,
    };
  }

  const base =
    tier === 'ultra'
      ? { sharpness: 0.56, clarity: 0.15, vibrance: 0.055 }
      : options.isMobileViewport
        ? { sharpness: 0.52, clarity: 0.13, vibrance: 0.045 }
        : { sharpness: 0.54, clarity: 0.14, vibrance: 0.05 };

  const tuning = options.chapterId ? CHAPTER_TUNING[options.chapterId] : null;

  return {
    enabled: true,
    sharpness: clamp(base.sharpness + (tuning?.sharpnessDelta ?? 0), 0, 0.85),
    clarity: clamp(base.clarity + (tuning?.clarityDelta ?? 0), 0, 0.25),
    vibrance: clamp(base.vibrance + (tuning?.vibranceDelta ?? 0), 0, 0.15),
  };
}

/**
 * Pure reference implementation of the single-channel Contrast-Adaptive Sharpening (CAS)
 * 5-tap kernel with obsidian dark-floor protection (used for unit verification and parity
 * with the WebGL fragment shader).
 */
export function computeCasChannel(
  center: number,
  north: number,
  south: number,
  east: number,
  west: number,
  sharpness: number
): number {
  const safeSharp = clamp(sharpness, 0, 1);
  if (safeSharp <= 0) return clamp(center, 0, 1);

  const mn = Math.min(center, north, south, east, west);
  const mx = Math.max(center, north, south, east, west);

  // Protect obsidian #0D0E10 studio shadows (luma ~0.053) from noise amplification or edge seams
  const shadowMask = smoothstep(0.058, 0.13, mx);
  if (shadowMask <= 0) return clamp(center, 0, 1);

  const amp = clamp(Math.min(mn, 1.0 - mx) / Math.max(mx, 1e-4), 0, 1);
  const peak = -(1.0 / (8.0 - 3.0 * safeSharp));
  const w = Math.sqrt(amp) * peak * shadowMask;

  const numer = (north + south + east + west) * w + center;
  const denom = 1.0 + 4.0 * w;
  return clamp(numer / Math.max(denom, 1e-4), 0, 1);
}

const VERTEX_SHADER_SOURCE = `
attribute vec2 aPosition;
varying vec2 vUv;

void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

// Single-pass 5-tap AMD FidelityFX CAS + obsidian-protected filmic micro-contrast & natural vibrance
const FRAGMENT_SHADER_SOURCE = `
precision mediump float;

uniform sampler2D uTexture;
uniform vec2 uTexelSize;
uniform float uSharpness;
uniform float uClarity;
uniform float uVibrance;

varying vec2 vUv;

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

void main() {
  // Flip Y because 2D canvas origin is top-left while WebGL texture origin is bottom-left
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);

  vec3 c = texture2D(uTexture, uv).rgb;
  vec3 n = texture2D(uTexture, uv + vec2(0.0, -uTexelSize.y)).rgb;
  vec3 s = texture2D(uTexture, uv + vec2(0.0,  uTexelSize.y)).rgb;
  vec3 e = texture2D(uTexture, uv + vec2( uTexelSize.x, 0.0)).rgb;
  vec3 w = texture2D(uTexture, uv + vec2(-uTexelSize.x, 0.0)).rgb;

  // Per-channel local contrast range for halo-free Contrast-Adaptive Sharpening
  vec3 mn = min(min(min(n, s), min(e, w)), c);
  vec3 mx = max(max(max(n, s), max(e, w)), c);

  // Smooth obsidian shadow floor mask so #0D0E10 background remains 100% untouched & seamless
  float maxLuma = max(mx.r, max(mx.g, mx.b));
  if (maxLuma <= 0.058) {
    gl_FragColor = vec4(c, 1.0);
    return;
  }
  float shadowMask = smoothstep(0.058, 0.13, maxLuma);

  vec3 amp = clamp(min(mn, 1.0 - mx) / max(mx, vec3(0.0001)), 0.0, 1.0);
  vec3 sqrtAmp = sqrt(amp);

  float peak = -(1.0 / (8.0 - 3.0 * clamp(uSharpness, 0.0, 0.95)));
  vec3 weight = sqrtAmp * peak * shadowMask;

  vec3 sharpened = clamp(((n + s + e + w) * weight + c) / max(1.0 + 4.0 * weight, vec3(0.0001)), 0.0, 1.0);

  // Subtle shadow-protected filmic S-curve micro-contrast for realistic glass/metal depth
  float y = luma(sharpened);
  float clarityMask = smoothstep(0.065, 0.16, y) * (1.0 - smoothstep(0.90, 1.0, y));
  float sCurve = y * y * (3.0 - 2.0 * y);
  float targetY = mix(y, sCurve, uClarity * clarityMask);
  float lumaScale = targetY / max(y, 0.0001);
  vec3 graded = clamp(sharpened * mix(1.0, lumaScale, clarityMask), 0.0, 1.0);

  // Highlight- & shadow-safe natural vibrance (lifts muted textures without over-saturating neon/skin)
  float maxC = max(graded.r, max(graded.g, graded.b));
  float minC = min(graded.r, min(graded.g, graded.b));
  float sat = maxC - minC;
  float vibAmount = uVibrance * (1.0 - sat) * shadowMask;
  float gradedY = luma(graded);
  vec3 finalColor = clamp(mix(vec3(gradedY), graded, 1.0 + vibAmount), 0.0, 1.0);

  gl_FragColor = vec4(finalColor, 1.0);
}
`;

export interface WebGLHeroEnhancer {
  present: (sourceCanvas: HTMLCanvasElement, params: HeroEnhancerParams) => boolean;
  isLost: () => boolean;
  dispose: () => void;
}

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

/**
 * Creates a lightweight, zero-dependency WebGL 1 presenter that runs 5-tap
 * Contrast-Adaptive Sharpening + shadow-protected clarity on demand.
 * Returns null cleanly if WebGL is unavailable, letting the 2D canvas render directly.
 */
export function createWebGLHeroEnhancer(
  glCanvas: HTMLCanvasElement,
  onContextLost?: () => void
): WebGLHeroEnhancer | null {
  let gl: WebGLRenderingContext | null = null;
  try {
    const attrs: WebGLContextAttributes = {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    };
    gl =
      (glCanvas.getContext('webgl', attrs) as WebGLRenderingContext | null) ??
      (glCanvas.getContext('experimental-webgl', attrs) as WebGLRenderingContext | null);
  } catch {
    return null;
  }

  if (!gl) return null;

  const vert = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE);
  if (!vert || !frag) {
    if (vert) gl.deleteShader(vert);
    if (frag) gl.deleteShader(frag);
    return null;
  }

  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    return null;
  }

  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.linkProgram(program);
  gl.deleteShader(vert);
  gl.deleteShader(frag);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }

  // Fullscreen oversized triangle (3 vertices, zero index buffer overhead)
  const vertexBuffer = gl.createBuffer();
  if (!vertexBuffer) {
    gl.deleteProgram(program);
    return null;
  }

  gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 3, -1, -1, 3]),
    gl.STATIC_DRAW
  );

  const aPosition = gl.getAttribLocation(program, 'aPosition');
  const uTexture = gl.getUniformLocation(program, 'uTexture');
  const uTexelSize = gl.getUniformLocation(program, 'uTexelSize');
  const uSharpness = gl.getUniformLocation(program, 'uSharpness');
  const uClarity = gl.getUniformLocation(program, 'uClarity');
  const uVibrance = gl.getUniformLocation(program, 'uVibrance');

  const texture = gl.createTexture();
  if (!texture || aPosition < 0) {
    if (texture) gl.deleteTexture(texture);
    gl.deleteBuffer(vertexBuffer);
    gl.deleteProgram(program);
    return null;
  }

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  gl.useProgram(program);
  gl.enableVertexAttribArray(aPosition);
  gl.vertexAttribPointer(aPosition, 2, gl.FLOAT, false, 0, 0);
  gl.uniform1i(uTexture, 0);

  let lost = false;
  let disposed = false;
  let texW = 0;
  let texH = 0;

  const handleContextLost = (event: Event) => {
    event.preventDefault();
    lost = true;
    texW = 0;
    texH = 0;
    onContextLost?.();
  };

  glCanvas.addEventListener('webglcontextlost', handleContextLost, false);

  return {
    present(sourceCanvas: HTMLCanvasElement, params: HeroEnhancerParams): boolean {
      if (disposed || lost || !gl || gl.isContextLost()) {
        lost = true;
        return false;
      }

      const w = sourceCanvas.width;
      const h = sourceCanvas.height;
      if (w < 2 || h < 2) return false;

      if (glCanvas.width !== w || glCanvas.height !== h) {
        glCanvas.width = w;
        glCanvas.height = h;
      }

      gl.viewport(0, 0, w, h);
      gl.useProgram(program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      if (texW !== w || texH !== h) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
        texW = w;
        texH = h;
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
      }

      gl.uniform2f(uTexelSize, 1.0 / w, 1.0 / h);
      gl.uniform1f(uSharpness, params.enabled ? params.sharpness : 0);
      gl.uniform1f(uClarity, params.enabled ? params.clarity : 0);
      gl.uniform1f(uVibrance, params.enabled ? params.vibrance : 0);

      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return true;
    },

    isLost(): boolean {
      return lost || disposed || !gl || gl.isContextLost();
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      glCanvas.removeEventListener('webglcontextlost', handleContextLost, false);
      if (gl && !gl.isContextLost()) {
        gl.deleteTexture(texture);
        gl.deleteBuffer(vertexBuffer);
        gl.deleteProgram(program);
      }
      glCanvas.width = 1;
      glCanvas.height = 1;
    },
  };
}
