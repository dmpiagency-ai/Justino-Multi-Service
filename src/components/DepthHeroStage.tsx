import { useEffect, useRef, useState } from 'react';

export interface DepthHeroStageProps {
  imageSrc: string;
  depthSrc: string;
  alt: string;
  className?: string;
  /** CSS object-position normalized (0..1 from top-left), default { x: 0.5, y: 0.46 } */
  objectPosition?: { x: number; y: number };
  /** Multi-step parallax displacement strength (natural range: 0.022–0.030) */
  strength?: number;
  /** Overscan zoom factor preventing empty edges during camera tilt (~1.055) */
  overscan?: number;
  reducedMotion?: boolean;
  onStatusChange?: (status: 'loading' | 'active' | 'fallback') => void;
}

const VERTEX_SHADER_SOURCE = `
  attribute vec2 aPosition;
  varying vec2 vUv;
  void main() {
    vUv = aPosition * 0.5 + 0.5;
    gl_Position = vec4(aPosition, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER_SOURCE = `
  precision mediump float;

  varying vec2 vUv;

  uniform sampler2D uImage;
  uniform sampler2D uDepth;
  uniform float uCanvasAspect;
  uniform float uImageAspect;
  uniform vec2 uObjectPos;
  uniform float uOverscan;
  uniform float uDolly;
  uniform float uStrength;
  uniform vec2 uPointer;

  vec2 computeCoverUv(vec2 uv, float canvasAspect, float imageAspect, vec2 objPos, float scale) {
    vec2 p = (uv - 0.5) / max(scale, 1.0) + 0.5;
    vec2 result = p;
    if (canvasAspect > imageAspect) {
      float ratio = imageAspect / canvasAspect;
      result.y = (p.y - objPos.y) * ratio + objPos.y;
    } else {
      float ratio = canvasAspect / imageAspect;
      result.x = (p.x - objPos.x) * ratio + objPos.x;
    }
    return clamp(result, 0.001, 0.999);
  }

  void main() {
    vec2 baseUv = computeCoverUv(vUv, uCanvasAspect, uImageAspect, uObjectPos, uOverscan * uDolly);

    // Subtle 2.5D raymarch-lite multi-step occlusion (6 steps) centered at depth = 0.5
    vec2 parallaxVec = vec2(uPointer.x, -uPointer.y) * uStrength;

    const int STEPS = 6;
    float stepSize = 1.0 / float(STEPS);
    float currentLayer = 1.0;
    float prevLayer = 1.0;
    float prevDelta = 0.0;

    vec2 startUv = baseUv - parallaxVec * 0.5;
    vec2 currUv = clamp(startUv, 0.001, 0.999);
    float currDepth = texture2D(uDepth, currUv).r;
    float delta = currDepth - currentLayer;

    for (int i = 0; i < STEPS; i++) {
      if (delta >= 0.0) {
        break;
      }
      prevLayer = currentLayer;
      prevDelta = delta;
      currentLayer -= stepSize;
      currUv = clamp(startUv + parallaxVec * (1.0 - currentLayer), 0.001, 0.999);
      currDepth = texture2D(uDepth, currUv).r;
      delta = currDepth - currentLayer;
    }

    float denom = delta - prevDelta;
    float weight = abs(denom) > 0.0001 ? clamp(delta / denom, 0.0, 1.0) : 0.0;
    vec2 prevUv = clamp(startUv + parallaxVec * (1.0 - prevLayer), 0.001, 0.999);
    vec2 finalUv = mix(currUv, prevUv, weight);

    vec3 color = texture2D(uImage, finalUv).rgb;

    // Whisper-quiet specular & rim glint following virtual camera direction
    float dC = texture2D(uDepth, finalUv).r;
    float texel = 0.004;
    float dR = texture2D(uDepth, clamp(finalUv + vec2(texel, 0.0), 0.001, 0.999)).r;
    float dU = texture2D(uDepth, clamp(finalUv + vec2(0.0, texel), 0.001, 0.999)).r;
    vec3 normal = normalize(vec3((dC - dR) * 6.0, (dC - dU) * 6.0, 1.0));

    vec3 lightDir = normalize(vec3(uPointer.x * 0.85 + 0.15, -uPointer.y * 0.75 + 0.35, 1.0));
    vec3 viewDir = normalize(vec3(-uPointer.x * 0.35, uPointer.y * 0.35, 1.0));
    vec3 halfVec = normalize(lightDir + viewDir);

    float spec = pow(max(dot(normal, halfVec), 0.0), 28.0);
    float fgMask = smoothstep(0.38, 0.78, dC);
    float rim = pow(1.0 - max(dot(normal, viewDir), 0.0), 3.0) * fgMask;

    float distToLight = length((finalUv - 0.5) - vec2(uPointer.x * 0.22, -uPointer.y * 0.22));
    float sheen = smoothstep(0.45, 0.0, distToLight) * smoothstep(0.55, 0.85, dC);

    // Protect deep #0D0E10 studio blacks from ever washing out
    float luma = dot(color, vec3(0.299, 0.587, 0.114));
    float nonBlackMask = smoothstep(0.05, 0.22, luma);

    float highlight = (spec * 0.055 + rim * 0.045 + sheen * 0.04) * fgMask * nonBlackMask;
    color += vec3(0.97, 0.96, 0.94) * highlight;

    gl_FragColor = vec4(color, 1.0);
  }
`;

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

function createProgram(
  gl: WebGLRenderingContext,
  vertexSrc: string,
  fragmentSrc: string
): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertexSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load ${src}`));
    img.src = src;
  });
}

function configureTexture(
  gl: WebGLRenderingContext,
  texture: WebGLTexture,
  image: HTMLImageElement
) {
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
}

/**
 * Pure WebGL 2.5D depth-map inspection stage for Cena 1 (01 · Smartphones).
 * Renders a crisp <img> underneath as permanent fallback and only reveals the
 * WebGL <canvas> after both image and depth textures load and draw cleanly.
 */
export function DepthHeroStage({
  imageSrc,
  depthSrc,
  alt,
  className = '',
  objectPosition = { x: 0.5, y: 0.46 },
  strength = 0.026,
  overscan = 1.055,
  reducedMotion = false,
  onStatusChange,
}: DepthHeroStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'active' | 'fallback'>('loading');

  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  const updateStatus = (next: 'loading' | 'active' | 'fallback') => {
    setStatus(next);
    onStatusChangeRef.current?.(next);
  };

  useEffect(() => {
    if (reducedMotion) {
      updateStatus('fallback');
      return;
    }

    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let disposed = false;
    let rafId = 0;
    let isInView = true;
    let isTabHidden = typeof document !== 'undefined' ? document.hidden : false;
    let isReady = false;
    let contextLost = false;

    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'default',
      preserveDrawingBuffer: false,
    });

    if (!gl) {
      updateStatus('fallback');
      return;
    }

    const program = createProgram(gl, VERTEX_SHADER_SOURCE, FRAGMENT_SHADER_SOURCE);
    if (!program) {
      updateStatus('fallback');
      return;
    }

    const positionBuffer = gl.createBuffer();
    const imageTex = gl.createTexture();
    const depthTex = gl.createTexture();
    if (!positionBuffer || !imageTex || !depthTex) {
      if (positionBuffer) gl.deleteBuffer(positionBuffer);
      if (imageTex) gl.deleteTexture(imageTex);
      if (depthTex) gl.deleteTexture(depthTex);
      gl.deleteProgram(program);
      updateStatus('fallback');
      return;
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    gl.useProgram(program);
    const aPositionLoc = gl.getAttribLocation(program, 'aPosition');
    gl.enableVertexAttribArray(aPositionLoc);
    gl.vertexAttribPointer(aPositionLoc, 2, gl.FLOAT, false, 0, 0);

    const uImageLoc = gl.getUniformLocation(program, 'uImage');
    const uDepthLoc = gl.getUniformLocation(program, 'uDepth');
    const uCanvasAspectLoc = gl.getUniformLocation(program, 'uCanvasAspect');
    const uImageAspectLoc = gl.getUniformLocation(program, 'uImageAspect');
    const uObjectPosLoc = gl.getUniformLocation(program, 'uObjectPos');
    const uOverscanLoc = gl.getUniformLocation(program, 'uOverscan');
    const uDollyLoc = gl.getUniformLocation(program, 'uDolly');
    const uStrengthLoc = gl.getUniformLocation(program, 'uStrength');
    const uPointerLoc = gl.getUniformLocation(program, 'uPointer');

    gl.uniform1i(uImageLoc, 0);
    gl.uniform1i(uDepthLoc, 1);
    gl.uniform2f(uObjectPosLoc, objectPosition.x, 1 - objectPosition.y);
    gl.uniform1f(uOverscanLoc, overscan);
    gl.uniform1f(uStrengthLoc, strength);

    // Camera animation state
    let hasInteracted = false;
    let isDragging = false;
    let activePointerId: number | null = null;
    let dragStartX = 0;
    let dragStartY = 0;
    let dragOriginCamX = 0;
    let dragOriginCamY = 0;

    let currentX = 0;
    let currentY = 0;
    let velocityX = 0;
    let velocityY = 0;
    let targetX = 0;
    let targetY = 0;

    let scrollExit = 0;
    let currentDolly = 1;
    let targetDolly = 1;

    let imageAspect = 720 / 1280;
    let canvasAspect = 390 / 844;
    let lastFrameTime = performance.now();
    const idleStartTime = lastFrameTime;

    const syncCanvasSize = () => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const nextW = Math.round(rect.width * dpr);
      const nextH = Math.round(rect.height * dpr);
      if (canvas.width !== nextW || canvas.height !== nextH) {
        canvas.width = nextW;
        canvas.height = nextH;
      }
      canvasAspect = rect.width / rect.height;
      gl.viewport(0, 0, canvas.width, canvas.height);
    };

    const drawFrame = () => {
      if (disposed || !isReady || contextLost) return;
      gl.useProgram(program);
      gl.uniform1f(uCanvasAspectLoc, canvasAspect);
      gl.uniform1f(uImageAspectLoc, imageAspect);
      gl.uniform1f(uDollyLoc, currentDolly);
      gl.uniform2f(uPointerLoc, currentX, currentY);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, imageTex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, depthTex);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };

    const stopLoop = () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const tick = (now: number) => {
      rafId = 0;
      if (disposed || !isReady || contextLost || !isInView || isTabHidden) {
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
      lastFrameTime = now;

      let goalX = targetX;
      let goalY = targetY + scrollExit * 0.28;

      if (!hasInteracted && !isDragging) {
        const elapsed = (now - idleStartTime) / 1000;
        goalX = Math.sin(elapsed * 0.62) * 0.18;
        goalY += Math.cos(elapsed * 0.44) * 0.14;
      }

      goalX = Math.max(-1, Math.min(1, goalX));
      goalY = Math.max(-1, Math.min(1, goalY));

      // Light damped spring settlement
      const stiffness = isDragging ? 140 : 48;
      const damping = isDragging ? 22 : 12;
      const ax = (goalX - currentX) * stiffness - velocityX * damping;
      const ay = (goalY - currentY) * stiffness - velocityY * damping;
      velocityX += ax * dt;
      velocityY += ay * dt;
      currentX += velocityX * dt;
      currentY += velocityY * dt;

      currentDolly += (targetDolly - currentDolly) * Math.min(1, dt * 10);

      drawFrame();

      const unsettled =
        Math.abs(goalX - currentX) > 0.0015 ||
        Math.abs(goalY - currentY) > 0.0015 ||
        Math.abs(velocityX) > 0.0015 ||
        Math.abs(velocityY) > 0.0015 ||
        Math.abs(targetDolly - currentDolly) > 0.0005;

      const keepIdleAlive = !hasInteracted && !isDragging;
      if (unsettled || isDragging || keepIdleAlive) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const wakeLoop = () => {
      if (disposed || !isReady || contextLost || !isInView || isTabHidden) return;
      if (rafId === 0) {
        lastFrameTime = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      hasInteracted = true;
      isDragging = true;
      activePointerId = e.pointerId;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      dragOriginCamX = targetX;
      dragOriginCamY = targetY;
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if capture is unsupported
      }
      wakeLoop();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!isDragging || activePointerId !== e.pointerId) return;
      const rect = container.getBoundingClientRect();
      const spanX = Math.max(120, rect.width * 0.34);
      const spanY = Math.max(140, rect.height * 0.28);
      targetX = Math.max(-1, Math.min(1, dragOriginCamX + (e.clientX - dragStartX) / spanX));
      targetY = Math.max(-1, Math.min(1, dragOriginCamY + (e.clientY - dragStartY) / spanY));
      wakeLoop();
    };

    const endDrag = (e: PointerEvent) => {
      if (activePointerId !== e.pointerId) return;
      isDragging = false;
      activePointerId = null;
      targetX = 0;
      targetY = 0;
      try {
        if (canvas.hasPointerCapture(e.pointerId)) {
          canvas.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore already released capture
      }
      wakeLoop();
    };

    const onScroll = () => {
      const vh = window.innerHeight || 844;
      scrollExit = Math.max(0, Math.min(1, window.scrollY / vh));
      targetDolly = 1 + scrollExit * 0.03;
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

    const onContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
      stopLoop();
      updateStatus('fallback');
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            syncCanvasSize();
            drawFrame();
          })
        : null;
    resizeObserver?.observe(container);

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

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('webglcontextlost', onContextLost);
    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);

    syncCanvasSize();
    onScroll();

    Promise.all([loadImage(imageSrc), loadImage(depthSrc)])
      .then(([img, depthImg]) => {
        if (disposed || contextLost) return;
        imageAspect =
          img.naturalWidth > 0 && img.naturalHeight > 0
            ? img.naturalWidth / img.naturalHeight
            : 720 / 1280;

        gl.activeTexture(gl.TEXTURE0);
        configureTexture(gl, imageTex, img);
        gl.activeTexture(gl.TEXTURE1);
        configureTexture(gl, depthTex, depthImg);

        syncCanvasSize();
        isReady = true;
        drawFrame();
        updateStatus('active');
        wakeLoop();
      })
      .catch(() => {
        if (disposed) return;
        updateStatus('fallback');
      });

    return () => {
      disposed = true;
      stopLoop();
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', endDrag);
      canvas.removeEventListener('pointercancel', endDrag);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('visibilitychange', onVisibilityChange);

      try {
        gl.deleteTexture(imageTex);
        gl.deleteTexture(depthTex);
        gl.deleteBuffer(positionBuffer);
        gl.deleteProgram(program);
      } catch {
        // Ignore cleanup errors if context was already torn down
      }
    };
  }, [depthSrc, imageSrc, objectPosition.x, objectPosition.y, overscan, reducedMotion, strength]);

  return (
    <div
      ref={containerRef}
      data-testid="depth-hero-stage"
      data-depth-status={status}
      data-depth-strength={strength}
      data-depth-overscan={overscan}
      className={`relative overflow-hidden bg-[#0D0E10] ${className}`}
    >
      {/* Permanent crisp fallback <img> (stays sharp on reduced-motion, WebGL failure, or missing depth map) */}
      <img
        src={imageSrc}
        alt={alt}
        referrerPolicy="no-referrer"
        decoding="async"
        loading="eager"
        fetchPriority="high"
        draggable={false}
        style={{
          objectPosition: `${objectPosition.x * 100}% ${objectPosition.y * 100}%`,
        }}
        className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
      />

      {/* Pure WebGL 2.5D inspection canvas — pan-y lets vertical scroll pass natively */}
      {!reducedMotion ? (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          data-testid="depth-hero-canvas"
          style={{ touchAction: 'pan-y' }}
          className={`absolute inset-0 w-full h-full block transition-opacity duration-300 ease-out ${
            status === 'active' ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        />
      ) : null}
    </div>
  );
}
