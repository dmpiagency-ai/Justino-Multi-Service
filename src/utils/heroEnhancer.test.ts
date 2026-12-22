import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAdaptiveBudget, FrameBudgetWatchdog } from './deviceTier';
import { computeCasChannel, resolveHeroEnhancerParams } from './heroEnhancer';

test('resolveHeroEnhancerParams disables enhancement on lite tier or after watchdog downgrade', () => {
  const lite = resolveHeroEnhancerParams('lite', {
    isMobileViewport: true,
    chapterId: 'smartphones',
  });
  assert.equal(lite.enabled, false);
  assert.equal(lite.sharpness, 0);
  assert.equal(lite.clarity, 0);
  assert.equal(lite.vibrance, 0);

  const downgraded = resolveHeroEnhancerParams('ultra', {
    downgraded: true,
    chapterId: 'viaturas',
  });
  assert.equal(downgraded.enabled, false);
  assert.equal(downgraded.sharpness, 0);
});

test('resolveHeroEnhancerParams enables balanced & ultra tiers within safe bounds per chapter', () => {
  const mobileBalanced = resolveHeroEnhancerParams('balanced', {
    isMobileViewport: true,
    chapterId: 'smartphones',
  });
  assert.equal(mobileBalanced.enabled, true);
  assert.ok(mobileBalanced.sharpness > 0.45 && mobileBalanced.sharpness <= 0.85);
  assert.ok(mobileBalanced.clarity > 0.1 && mobileBalanced.clarity <= 0.25);

  const desktopUltra = resolveHeroEnhancerParams('ultra', {
    isMobileViewport: false,
    chapterId: 'viaturas',
  });
  assert.equal(desktopUltra.enabled, true);
  assert.ok(desktopUltra.sharpness >= mobileBalanced.sharpness - 0.05);
  assert.ok(desktopUltra.clarity > mobileBalanced.clarity);
});

test('computeCasChannel preserves pure obsidian dark floor, avoids flat bias, and boosts subtle micro-contrast', () => {
  // Obsidian #0D0E10 pixel (~14/255 = 0.0549) must remain strictly untouched (no noise or seam)
  const obsidian = 14 / 255;
  const darkOut = computeCasChannel(obsidian, 13 / 255, 13 / 255, 14 / 255, 13 / 255, 0.65);
  assert.equal(darkOut, obsidian);

  // Flat mid-tone region must return exact center without brightness shift
  const flatOut = computeCasChannel(0.5, 0.5, 0.5, 0.5, 0.5, 0.65);
  assert.ok(Math.abs(flatOut - 0.5) < 1e-6);

  // Fine local texture peak (e.g. brushed metal highlight) gets measurably crisper
  const texturedOut = computeCasChannel(0.56, 0.48, 0.48, 0.48, 0.48, 0.6);
  assert.ok(texturedOut > 0.56 && texturedOut < 0.72, `Expected crisp bounded boost, got ${texturedOut}`);

  // Extreme 0..1 hard edge stays strictly clamped within [0, 1] without overshoot
  const hardEdge = computeCasChannel(1.0, 0.0, 0.0, 0.0, 0.0, 0.8);
  assert.equal(hardEdge, 1.0);
});

test('adaptive device budgets & 2-stage watchdog reset behave safely across tiers', () => {
  const liteBudget = computeAdaptiveBudget({
    viewportWidth: 360,
    devicePixelRatio: 3,
    isCoarsePointer: true,
    deviceMemoryGb: 2,
    hardwareConcurrency: 4,
    effectiveConnectionType: '3g',
  });
  assert.equal(liteBudget.tier, 'lite');
  assert.equal(liteBudget.enableHeroEnhancer, false);

  const mobileBalanced = computeAdaptiveBudget({
    viewportWidth: 390,
    devicePixelRatio: 3,
    isCoarsePointer: true,
    deviceMemoryGb: 6,
    hardwareConcurrency: 6,
    effectiveConnectionType: '4g',
  });
  assert.equal(mobileBalanced.tier, 'balanced');
  // Phones skip the per-frame WebGL texture upload (readback stall) but keep all original frames + sub-frame crossfade
  assert.equal(mobileBalanced.enableHeroEnhancer, false);
  assert.equal(mobileBalanced.enableFrameBlend, true);
  assert.equal(liteBudget.frameStride, 1);
  assert.equal(liteBudget.enableFrameBlend, true);
  assert.equal(liteBudget.maxDecodeHeight, 960);
  assert.ok(mobileBalanced.dprCap >= 1.5 && mobileBalanced.dprCap <= 1.65);
  assert.equal(mobileBalanced.smoothingQuality, 'medium');

  const watchdog = new FrameBudgetWatchdog(28, 3);
  assert.equal(watchdog.recordFrameDelta(35), false);
  assert.equal(watchdog.recordFrameDelta(35), false);
  assert.equal(watchdog.recordFrameDelta(35), true);
  assert.equal(watchdog.hasDowngraded(), true);

  watchdog.reset();
  assert.equal(watchdog.hasDowngraded(), false);
  assert.equal(watchdog.recordFrameDelta(35), false);
});
