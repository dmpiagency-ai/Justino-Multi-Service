import test from 'node:test';
import assert from 'node:assert/strict';
import { MEDIA_CHAPTERS } from '../data/chapters';
import {
  MOBILE_HERO_SLIDES,
  clampSlideIndex,
  classifyPointerGestureMode,
  computeDampedDragX,
  computeNextAutoAdvanceIndex,
  computeSlideIndexFromScroll,
  computeSwipeParallax,
  computeVerticalCurtainState,
  computeVideoProgress,
  getAdjacentPosterIndices,
  getFallbackDurationSec,
  resolveChapterIndexById,
  resolveHorizontalFlickTarget,
  resolvePointerReleaseAction,
  resolveSlideVideoLoadState,
  resolveVideoDurationSec,
  shouldAllowVideoMount,
  shouldAutoAdvance,
  shouldPlaySlideVideo,
  shouldTriggerOneShotAutoAdvance,
} from './mobileShowcase';

test('MOBILE_HERO_SLIDES aligns 1:1 with MEDIA_CHAPTERS, curated WebP posters, and Cloudinary mobileVideoUrl', () => {
  assert.equal(MOBILE_HERO_SLIDES.length, MEDIA_CHAPTERS.length);
  for (let i = 0; i < MEDIA_CHAPTERS.length; i++) {
    const slide = MOBILE_HERO_SLIDES[i];
    const chapter = MEDIA_CHAPTERS[i];
    assert.equal(slide.id, chapter.id);
    assert.equal(slide.index, chapter.index);
    assert.equal(slide.chapterIndex, i);
    assert.ok(slide.imagePath.startsWith('/frames/'));
    assert.ok(slide.imagePath.endsWith('.webp'));
    assert.ok(slide.taglineHighlight.length > 0);
    assert.ok(
      typeof chapter.mobileVideoUrl === 'string' &&
        chapter.mobileVideoUrl.startsWith('https://res.cloudinary.com/dwlfwnbt0/video/upload/') &&
        chapter.mobileVideoUrl.endsWith('.mp4')
    );
  }
});

test('clampSlideIndex bounds values cleanly', () => {
  assert.equal(clampSlideIndex(-3, 5), 0);
  assert.equal(clampSlideIndex(0, 5), 0);
  assert.equal(clampSlideIndex(2, 5), 2);
  assert.equal(clampSlideIndex(9, 5), 4);
  assert.equal(clampSlideIndex(Number.NaN, 5), 0);
});

test('computeSlideIndexFromScroll snaps to nearest slide across widths', () => {
  assert.equal(computeSlideIndexFromScroll(0, 390, 5), 0);
  assert.equal(computeSlideIndexFromScroll(190, 390, 5), 0);
  assert.equal(computeSlideIndexFromScroll(200, 390, 5), 1);
  assert.equal(computeSlideIndexFromScroll(780, 390, 5), 2);
  assert.equal(computeSlideIndexFromScroll(1560, 390, 5), 4);
  assert.equal(computeSlideIndexFromScroll(2400, 390, 5), 4);
  assert.equal(computeSlideIndexFromScroll(500, 0, 5), 0);
});

test('computeNextAutoAdvanceIndex wraps cleanly from 05 back to 01', () => {
  assert.equal(computeNextAutoAdvanceIndex(0, 5), 1);
  assert.equal(computeNextAutoAdvanceIndex(3, 5), 4);
  assert.equal(computeNextAutoAdvanceIndex(4, 5), 0);
});

test('shouldAutoAdvance only activates when hero is in view, untouched, and motion allowed', () => {
  assert.equal(
    shouldAutoAdvance({
      isHeroInView: true,
      hasUserInteracted: false,
      prefersReducedMotion: false,
    }),
    true
  );
  assert.equal(
    shouldAutoAdvance({
      isHeroInView: false,
      hasUserInteracted: false,
      prefersReducedMotion: false,
    }),
    false
  );
  assert.equal(
    shouldAutoAdvance({
      isHeroInView: true,
      hasUserInteracted: true,
      prefersReducedMotion: false,
    }),
    false
  );
  assert.equal(
    shouldAutoAdvance({
      isHeroInView: true,
      hasUserInteracted: false,
      prefersReducedMotion: true,
    }),
    false
  );
});

test('resolveChapterIndexById maps media chapters and returns -1 for non-media sections', () => {
  assert.equal(resolveChapterIndexById('smartphones'), 0);
  assert.equal(resolveChapterIndexById('viaturas'), 1);
  assert.equal(resolveChapterIndexById('gaming'), 2);
  assert.equal(resolveChapterIndexById('casa-tech'), 3);
  assert.equal(resolveChapterIndexById('imoveis'), 4);
  assert.equal(resolveChapterIndexById('contacto'), -1);
});

test('resolveSlideVideoLoadState attaches src only for active (auto) and +/-1 neighbors (metadata)', () => {
  assert.deepEqual(resolveSlideVideoLoadState(0, 0, { allowVideo: true }), {
    shouldAttachSrc: true,
    preload: 'auto',
  });
  assert.deepEqual(resolveSlideVideoLoadState(1, 0, { allowVideo: true }), {
    shouldAttachSrc: true,
    preload: 'metadata',
  });
  assert.deepEqual(resolveSlideVideoLoadState(2, 0, { allowVideo: true }), {
    shouldAttachSrc: false,
    preload: 'none',
  });
  assert.deepEqual(resolveSlideVideoLoadState(1, 2, { allowVideo: true }), {
    shouldAttachSrc: true,
    preload: 'metadata',
  });
  assert.deepEqual(resolveSlideVideoLoadState(3, 2, { allowVideo: true }), {
    shouldAttachSrc: true,
    preload: 'metadata',
  });
  assert.deepEqual(resolveSlideVideoLoadState(0, 2, { allowVideo: true }), {
    shouldAttachSrc: false,
    preload: 'none',
  });
  assert.deepEqual(resolveSlideVideoLoadState(0, 0, { allowVideo: false }), {
    shouldAttachSrc: false,
    preload: 'none',
  });
});

test('shouldPlaySlideVideo allows strictly 1 active video only when in view, visible tab, motion ok, and saveData off', () => {
  const base = {
    slideIndex: 1,
    activeIndex: 1,
    isHeroInView: true,
    isTabHidden: false,
    prefersReducedMotion: false,
    saveData: false,
  };
  assert.equal(shouldPlaySlideVideo(base), true);
  assert.equal(shouldPlaySlideVideo({ ...base, slideIndex: 0 }), false);
  assert.equal(shouldPlaySlideVideo({ ...base, isHeroInView: false }), false);
  assert.equal(shouldPlaySlideVideo({ ...base, isTabHidden: true }), false);
  assert.equal(shouldPlaySlideVideo({ ...base, prefersReducedMotion: true }), false);
  assert.equal(shouldPlaySlideVideo({ ...base, saveData: true }), false);
});

test('one-shot duration fallbacks and progress clamp match real clips (4s for 01-04, 5s for 05)', () => {
  assert.equal(getFallbackDurationSec(0), 4);
  assert.equal(getFallbackDurationSec(3), 4);
  assert.equal(getFallbackDurationSec(4), 5);
  assert.equal(resolveVideoDurationSec(4.583, 3), 4.583);
  assert.equal(resolveVideoDurationSec(Number.NaN, 1), 4);
  assert.equal(resolveVideoDurationSec(0, 4), 5);
  assert.equal(computeVideoProgress(2, 4), 0.5);
  assert.equal(computeVideoProgress(9, 4), 1);
  assert.equal(computeVideoProgress(-1, 4), 0);
  assert.equal(computeVideoProgress(1, 0), 0);
});

test('shouldTriggerOneShotAutoAdvance advances 01..04 before interaction and stops permanently on 05', () => {
  const base = {
    hasUserInteracted: false,
    activeIndex: 0,
    totalSlides: 5,
    isHeroInView: true,
    isTabHidden: false,
    prefersReducedMotion: false,
  };
  assert.equal(shouldTriggerOneShotAutoAdvance(base), true);
  assert.equal(shouldTriggerOneShotAutoAdvance({ ...base, activeIndex: 3 }), true);
  assert.equal(shouldTriggerOneShotAutoAdvance({ ...base, activeIndex: 4 }), false);
  assert.equal(shouldTriggerOneShotAutoAdvance({ ...base, hasUserInteracted: true }), false);
  assert.equal(shouldTriggerOneShotAutoAdvance({ ...base, isHeroInView: false }), false);
  assert.equal(shouldTriggerOneShotAutoAdvance({ ...base, isTabHidden: true }), false);
  assert.equal(shouldTriggerOneShotAutoAdvance({ ...base, prefersReducedMotion: true }), false);
});

test('computeSwipeParallax stays exact at rest and guarantees zero black lateral edges across [-1, 1]', () => {
  const rest = computeSwipeParallax(0);
  assert.equal(rest.mediaTranslatePct, 0);
  assert.equal(rest.mediaScale, 1);
  assert.equal(rest.copyTranslatePx, 0);
  assert.equal(rest.copyOpacity, 1);

  for (const d of [-1, -0.75, -0.5, -0.25, 0.25, 0.5, 0.75, 1]) {
    const p = computeSwipeParallax(d);
    const shiftFrac = Math.abs(p.mediaTranslatePct) / 100;
    const edgeOverscanFrac = (p.mediaScale - 1) / 2;
    assert.ok(
      edgeOverscanFrac >= shiftFrac,
      `d=${d}: overscan ${edgeOverscanFrac} must cover shift ${shiftFrac}`
    );
    assert.ok(p.copyOpacity >= 0.25 && p.copyOpacity <= 1);
  }
});

test('classifyPointerGestureMode locks vertical cleanly before horizontal steals scroll', () => {
  assert.equal(classifyPointerGestureMode(4, 11, 'idle'), 'vertical');
  assert.equal(classifyPointerGestureMode(10, 11, 'idle'), 'vertical');
  assert.equal(classifyPointerGestureMode(-20, 6, 'idle'), 'horizontal');
  assert.equal(classifyPointerGestureMode(-12, 0, 'idle'), 'idle');
  assert.equal(classifyPointerGestureMode(30, 0, 'vertical'), 'vertical');
});

test('computeDampedDragX limits drag within +-34px and softens outer edges', () => {
  assert.equal(computeDampedDragX(-100, 1, 5), -25);
  assert.equal(computeDampedDragX(-300, 1, 5), -34);
  assert.equal(computeDampedDragX(300, 0, 5), 20);
  assert.equal(computeDampedDragX(-300, 4, 5), -20);
});

test('resolveHorizontalFlickTarget commits on distance >= 52 or fast flick >= 0.35 px/ms with >= 24px', () => {
  assert.equal(resolveHorizontalFlickTarget({ dx: -18, elapsedMs: 30, activeIndex: 0 }), null);
  assert.equal(resolveHorizontalFlickTarget({ dx: -28, elapsedMs: 60, activeIndex: 0 }), 1);
  assert.equal(resolveHorizontalFlickTarget({ dx: -52, elapsedMs: 400, activeIndex: 1 }), 2);
  assert.equal(resolveHorizontalFlickTarget({ dx: 30, elapsedMs: 60, activeIndex: 2 }), 1);
  assert.equal(resolveHorizontalFlickTarget({ dx: 60, elapsedMs: 200, activeIndex: 0 }), null);
  assert.equal(resolveHorizontalFlickTarget({ dx: -60, elapsedMs: 200, activeIndex: 4 }), null);
});

test('computeVerticalCurtainState maps scrollY to 0..54px, scale 1.02..1.08, and scrim 0..0.38', () => {
  const start = computeVerticalCurtainState(0, 844, false);
  assert.equal(start.yPx, 0);
  assert.equal(start.scale, 1.02);
  assert.equal(start.scrimOpacity, 0);

  const end = computeVerticalCurtainState(844, 844, false);
  assert.equal(end.yPx, 54);
  assert.equal(end.scale, 1.08);
  assert.equal(end.scrimOpacity, 0.38);

  const reduced = computeVerticalCurtainState(422, 844, true);
  assert.equal(reduced.yPx, 0);
  assert.equal(reduced.scale, 1);
  assert.equal(reduced.scrimOpacity, 0);
});

test('getAdjacentPosterIndices returns only valid immediate neighbors', () => {
  assert.deepEqual(getAdjacentPosterIndices(0, 5), [1]);
  assert.deepEqual(getAdjacentPosterIndices(2, 5), [1, 3]);
  assert.deepEqual(getAdjacentPosterIndices(4, 5), [3]);
  assert.deepEqual(getAdjacentPosterIndices(0, 1), []);
});

test('shouldAllowVideoMount enforces strict single-decoder and 120ms flick debounce', () => {
  const base = {
    slideIndex: 2,
    activeIndex: 2,
    videoMountIndex: 2,
    reducedMotion: false,
    isSaveDataLocked: false,
    hasVideoUrl: true,
    isFailed: false,
    isBlocked: false,
  };
  assert.equal(shouldAllowVideoMount(base), true);
  assert.equal(shouldAllowVideoMount({ ...base, videoMountIndex: 0 }), false);
  assert.equal(shouldAllowVideoMount({ ...base, slideIndex: 1 }), false);
  assert.equal(shouldAllowVideoMount({ ...base, reducedMotion: true }), false);
  assert.equal(shouldAllowVideoMount({ ...base, isSaveDataLocked: true }), false);
  assert.equal(shouldAllowVideoMount({ ...base, isFailed: true }), false);
  assert.equal(shouldAllowVideoMount({ ...base, isBlocked: true }), false);
});

test('resolvePointerReleaseAction deterministically maps tap, hold, flick, and vertical cancel', () => {
  assert.equal(
    resolvePointerReleaseAction({
      pointerState: 'pressing',
      dx: 3,
      dy: -4,
      elapsedMs: 110,
      didHoldPause: false,
    }),
    'tap'
  );
  assert.equal(
    resolvePointerReleaseAction({
      pointerState: 'holding',
      dx: 2,
      dy: 2,
      elapsedMs: 320,
      didHoldPause: true,
    }),
    'resume_from_hold'
  );
  assert.equal(
    resolvePointerReleaseAction({
      pointerState: 'horizontal_drag',
      dx: -60,
      dy: 4,
      elapsedMs: 140,
      didHoldPause: false,
    }),
    'flick_check'
  );
  assert.equal(
    resolvePointerReleaseAction({
      pointerState: 'vertical_scroll',
      dx: 0,
      dy: 45,
      elapsedMs: 150,
      didHoldPause: false,
    }),
    'cancel'
  );
  assert.equal(
    resolvePointerReleaseAction({
      pointerState: 'pressing',
      dx: 12,
      dy: 0,
      elapsedMs: 120,
      didHoldPause: false,
    }),
    'cancel'
  );
});


