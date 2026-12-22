import test from 'node:test';
import assert from 'node:assert/strict';
import { MEDIA_CHAPTERS } from '../data/chapters';
import {
  MOBILE_HERO_SLIDES,
  clampSlideIndex,
  computeNextAutoAdvanceIndex,
  computeSlideIndexFromScroll,
  computeSwipeParallax,
  computeVideoProgress,
  getFallbackDurationSec,
  resolveChapterIndexById,
  resolveSlideVideoLoadState,
  resolveVideoDurationSec,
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
