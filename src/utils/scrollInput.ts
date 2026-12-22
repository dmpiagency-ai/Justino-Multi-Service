import {
  classifyWheelInput,
  isScrollNavigationKey,
  type ScrollInputModality,
} from './scrolly';

export interface ScrollInputSnapshot {
  modality: ScrollInputModality;
  isTouchDragging: boolean;
  lastEventTimeMs: number;
  lastWheelDeltaY: number;
  lastKey: string | null;
}

type ModalityListener = (snapshot: ScrollInputSnapshot) => void;

const state: ScrollInputSnapshot = {
  modality: 'mouse-wheel',
  isTouchDragging: false,
  lastEventTimeMs: 0,
  lastWheelDeltaY: 0,
  lastKey: null,
};

let lastWheelTimeMs = 0;
let lastTouchTimeMs = 0;
let refCount = 0;
let attached = false;
const listeners = new Set<ModalityListener>();

function inferInitialModality(): ScrollInputModality {
  if (typeof window === 'undefined') return 'mouse-wheel';
  if (typeof window.matchMedia === 'function') {
    const coarse =
      window.matchMedia('(pointer: coarse)').matches ||
      window.matchMedia('(hover: none)').matches;
    if (coarse) return 'touch';
  }
  return 'mouse-wheel';
}

function syncRootAttribute() {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (root.dataset.inputModality !== state.modality) {
    root.dataset.inputModality = state.modality;
  }
  const dragAttr = state.isTouchDragging ? 'true' : 'false';
  if (root.dataset.touchDragging !== dragAttr) {
    root.dataset.touchDragging = dragAttr;
  }
}

function notify() {
  syncRootAttribute();
  for (const listener of listeners) {
    listener(state);
  }
}

function setModality(next: ScrollInputModality, dragging = state.isTouchDragging) {
  const changed = state.modality !== next || state.isTouchDragging !== dragging;
  state.modality = next;
  state.isTouchDragging = dragging;
  state.lastEventTimeMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (changed) {
    notify();
  }
}

function onTouchStart() {
  lastTouchTimeMs = performance.now();
  state.lastKey = null;
  setModality('touch', true);
}

function onTouchMove() {
  lastTouchTimeMs = performance.now();
  setModality('touch', true);
}

function onTouchEnd() {
  lastTouchTimeMs = performance.now();
  setModality('touch', false);
}

function onPointerDown(e: PointerEvent) {
  if (e.pointerType === 'touch' || e.pointerType === 'pen') {
    lastTouchTimeMs = performance.now();
    setModality('touch', true);
  }
}

function onWheel(e: WheelEvent) {
  if (e.ctrlKey) return;
  const now = performance.now();
  // Ignore tiny synthetic wheel events emitted immediately after touch lifting on mobile browsers
  if (now - lastTouchTimeMs < 240 && Math.abs(e.deltaY) < 12) return;

  const interval = lastWheelTimeMs > 0 ? now - lastWheelTimeMs : 120;
  lastWheelTimeMs = now;
  state.lastWheelDeltaY = e.deltaY;
  state.lastKey = null;

  const detected = classifyWheelInput(e.deltaY, e.deltaX, e.deltaMode, interval);
  setModality(detected, false);
}

function onKeyDown(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const target = e.target as HTMLElement | null;
  if (!isScrollNavigationKey(e.key, target?.tagName, Boolean(target?.isContentEditable))) {
    return;
  }
  state.lastKey = e.key;
  setModality('keyboard', false);
}

function attachGlobalListeners() {
  if (attached || typeof window === 'undefined') return;
  attached = true;
  state.modality = inferInitialModality();
  syncRootAttribute();

  window.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
  window.addEventListener('touchmove', onTouchMove, { passive: true, capture: true });
  window.addEventListener('touchend', onTouchEnd, { passive: true, capture: true });
  window.addEventListener('touchcancel', onTouchEnd, { passive: true, capture: true });
  window.addEventListener('pointerdown', onPointerDown, { passive: true, capture: true });
  window.addEventListener('wheel', onWheel, { passive: true, capture: true });
  window.addEventListener('keydown', onKeyDown, { passive: true, capture: true });
}

function detachGlobalListeners() {
  if (!attached || typeof window === 'undefined') return;
  attached = false;

  window.removeEventListener('touchstart', onTouchStart, { capture: true });
  window.removeEventListener('touchmove', onTouchMove, { capture: true });
  window.removeEventListener('touchend', onTouchEnd, { capture: true });
  window.removeEventListener('touchcancel', onTouchEnd, { capture: true });
  window.removeEventListener('pointerdown', onPointerDown, { capture: true });
  window.removeEventListener('wheel', onWheel, { capture: true });
  window.removeEventListener('keydown', onKeyDown, { capture: true });
}

/**
 * Returns the live zero-allocation input modality snapshot (safe to read every rAF tick).
 */
export function getScrollInputState(): Readonly<ScrollInputSnapshot> {
  return state;
}

/**
 * Ref-counted subscription attaching global mouse/trackpad/touch/keyboard detectors once.
 */
export function subscribeScrollInput(listener?: ModalityListener): () => void {
  refCount += 1;
  if (refCount === 1) {
    attachGlobalListeners();
  }
  if (listener) {
    listeners.add(listener);
  }

  return () => {
    if (listener) {
      listeners.delete(listener);
    }
    refCount = Math.max(0, refCount - 1);
    if (refCount === 0) {
      detachGlobalListeners();
    }
  };
}
