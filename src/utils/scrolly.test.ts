import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_CHAPTERS,
  BRAND_INFO,
  CLOSING_CHAPTER,
  CLOSING_STEPS,
  FAQ_ITEMS,
  MEDIA_CHAPTERS,
  PRESENCE_PILLARS,
  PRESENCE_SECTION,
  REQUEST_CATEGORIES,
  TOTAL_CHAPTERS,
} from '../data/chapters';
import {
  buildCategoryInquiryUrl,
  buildCustomRequestWhatsAppUrl,
  clampProgress,
  computeCoverDrawRect,
  formatChapterIndex,
  formatFrameUrl,
  getChapterCtaTarget,
  lerpProgress,
  progressToFrameIndex,
  progressToVideoTime,
  resolveChapterCtaUrl,
  resolveVipGroupUrl,
  validateCustomRequest,
} from './scrolly';

test('computeCoverDrawRect preserves aspect ratio across mobile and desktop viewports', () => {
  const mobile = computeCoverDrawRect(720, 1280, 390, 844, 1);
  assert.equal(Math.round(mobile.dh), 844);
  assert.ok(mobile.dw >= 390);

  const desktop = computeCoverDrawRect(1920, 1080, 1440, 900, 1);
  assert.equal(Math.round(desktop.dh), 900);
  assert.equal(Math.round(desktop.dw), 1600);
  assert.equal(Math.round(desktop.dx), -80);
});

test('lerpProgress, progressToFrameIndex, progressToVideoTime, and formatFrameUrl work accurately', () => {
  assert.equal(clampProgress(-0.2), 0);
  assert.equal(clampProgress(1.8), 1);
  assert.equal(lerpProgress(0, 1, 0.12), 0.12);
  assert.equal(lerpProgress(0.9998, 1, 0.12, 0.0004), 1);
  assert.equal(progressToFrameIndex(0, 60), 0);
  assert.equal(progressToFrameIndex(1, 60), 59);
  assert.equal(progressToVideoTime(0, 4), 0);
  assert.equal(Number(progressToVideoTime(1, 4).toFixed(2)), 3.96);
  assert.equal(formatFrameUrl('/frames/smartphones/', 0), '/frames/smartphones/frame_001.webp');
  assert.equal(formatChapterIndex(0), '01');
  assert.equal(formatChapterIndex(5), '06');
});

test('resolveVipGroupUrl supports VITE_VIP_GROUP_URL, NEXT_PUBLIC_VIP_GROUP_URL, and official WhatsApp fallback', () => {
  assert.equal(
    resolveVipGroupUrl({ VITE_VIP_GROUP_URL: 'https://chat.whatsapp.com/JustinoVip' }),
    'https://chat.whatsapp.com/JustinoVip'
  );
  assert.equal(
    resolveVipGroupUrl({ NEXT_PUBLIC_VIP_GROUP_URL: 'https://chat.whatsapp.com/NextVip' }),
    'https://chat.whatsapp.com/NextVip'
  );
  assert.equal(resolveVipGroupUrl({}), BRAND_INFO.defaultVipFallbackUrl);
});

test('hero CTA routing sends Smartphones, Gaming, and TVs & Portáteis to Grupo VIP while Viaturas and Casas use direct WhatsApp', () => {
  const customVip = 'https://chat.whatsapp.com/JustinoGrupoTeste';

  const expectedTargets: Record<string, 'group' | 'whatsapp'> = {
    smartphones: 'group',
    viaturas: 'whatsapp',
    gaming: 'group',
    'casa-tech': 'group',
    imoveis: 'whatsapp',
  };

  for (const ch of MEDIA_CHAPTERS) {
    assert.equal(ch.ctaTarget, expectedTargets[ch.id]);
    assert.equal(ch.ctaStyle, 'icon');
    assert.equal(getChapterCtaTarget(ch.id), expectedTargets[ch.id]);
    const url = resolveChapterCtaUrl(ch, customVip);
    if (expectedTargets[ch.id] === 'group') {
      assert.equal(url, customVip);
      assert.equal(resolveChapterCtaUrl(ch), BRAND_INFO.defaultVipFallbackUrl);
    } else {
      assert.ok(url.startsWith(`https://wa.me/${BRAND_INFO.whatsappDigits}?text=`));
    }
  }
});

test('custom request validation and WhatsApp message builders produce valid links', () => {
  const invalidShort = validateCustomRequest({
    category: 'Viaturas',
    details: 'abc',
    location: 'Polana',
  });
  assert.equal(invalidShort.valid, false);
  assert.ok(invalidShort.error);

  const valid = validateCustomRequest({
    category: 'Viaturas',
    details: 'SUV automático até 5 anos, cor escura',
    location: 'Sommerschield',
  });
  assert.equal(valid.valid, true);

  const requestUrl = buildCustomRequestWhatsAppUrl({
    category: 'Viaturas',
    details: 'SUV automático cor escura',
    location: 'Sommerschield',
  });
  assert.ok(requestUrl.startsWith(`https://wa.me/${BRAND_INFO.whatsappDigits}?text=`));
  const decoded = decodeURIComponent(requestUrl);
  assert.match(decoded, /Categoria: Viaturas/);
  assert.match(decoded, /Sommerschield/);

  const categoryUrl = buildCategoryInquiryUrl('Gaming');
  assert.match(decodeURIComponent(categoryUrl), /consolas, comandos e jogos disponíveis/);

  const tvsUrl = decodeURIComponent(buildCategoryInquiryUrl('TVs & Portáteis'));
  assert.match(tvsUrl, /Smart TVs, som, portáteis e eletrodomésticos/);
  assert.ok(!/aluguer|casas/i.test(tvsUrl), `TVs URL must not reference houses: ${tvsUrl}`);

  const casasUrl = decodeURIComponent(buildCategoryInquiryUrl('Casas'));
  assert.match(casasUrl, /casas para venda ou aluguer em Maputo e Matola/);
  assert.ok(!/TVs|portáteis/i.test(casasUrl), `Casas URL must not reference TVs: ${casasUrl}`);
});

test('all landing copy enforces zero prices, zero fixed brand/model names, and zero banned jargon', () => {
  assert.equal(ALL_CHAPTERS.length, TOTAL_CHAPTERS);
  assert.equal(MEDIA_CHAPTERS.length, 5);
  assert.equal(CLOSING_CHAPTER.index, '06');
  assert.equal(PRESENCE_PILLARS.length, 3);
  assert.equal(CLOSING_STEPS.length, 3);
  assert.equal(FAQ_ITEMS.length, 4);
  assert.equal(REQUEST_CATEGORIES.length, 7);

  const bannedPatterns =
    /(MZN|\$|€|iPhone|Samsung|Galaxy|PS5|PlayStation|GTA|Toyota|Golf|Volkswagen|MacBook|disco físico|Casa & Tech|Imóveis|imóvel|curadoria|ecossistema|revendedor autorizado|soluções integradas|zonas de referência|procedência acompanhada|prontos a levar hoje|ligar e jogar hoje)/i;

  assert.ok(!bannedPatterns.test(BRAND_INFO.coverageDisplay));
  assert.ok(!bannedPatterns.test(CLOSING_CHAPTER.footerCaption));
  assert.ok(!bannedPatterns.test(PRESENCE_SECTION.summary));
  assert.match(MEDIA_CHAPTERS[3].title, /^TVs & Portáteis$/);
  assert.ok(!/casa/i.test(MEDIA_CHAPTERS[3].title), 'Chapter 04 title must not include "Casa"');
  assert.equal(
    MEDIA_CHAPTERS[0].tagline,
    'Alta performance e fotos de qualidade na palma da sua mão por um preço imperdível.'
  );
  assert.equal(
    MEDIA_CHAPTERS[1].tagline,
    'Seguro, econômico, confortável, motor impecável e documentação em dia.'
  );
  assert.equal(
    MEDIA_CHAPTERS[2].tagline,
    'Fácil conexão e tecnologia de ponta para diversão sem limites em alta resolução.'
  );
  assert.equal(
    MEDIA_CHAPTERS[3].tagline,
    'Desempenho rápido para trabalhar e ecrã de cinema para relaxar.'
  );
  assert.equal(
    MEDIA_CHAPTERS[4].tagline,
    'Moradias Tipo 2 e Tipo 3 prontas a habitar. Conquiste a sua casa própria sem gastar demais.'
  );

  // Ensure hero taglines avoid banned terms, informal "tu", motivational clichés, and em-dashes
  const uniqueTaglines = new Set(MEDIA_CHAPTERS.map((c) => c.tagline));
  assert.equal(uniqueTaglines.size, MEDIA_CHAPTERS.length);
  const bannedTaglineTerms =
    /(todos os dias|todo o dia|diariamente|hoje|rodeios|na caixa|selados|\btu\b|\btua\b|\bteu\b|veres|testas|primeiro toque|altura dos seus planos|noite de lançamento|potência certa|—)/i;
  for (const ch of MEDIA_CHAPTERS) {
    assert.ok(
      !bannedTaglineTerms.test(ch.tagline),
      `Hero tagline contains banned term or em-dash: ${ch.tagline}`
    );
  }

  // Ensure every chapter CTA uses a distinct label (no cloned buttons) and avoids promo/WhatsApp/group labels
  const uniqueCtas = new Set(MEDIA_CHAPTERS.map((c) => c.inquiryLabel));
  assert.equal(uniqueCtas.size, MEDIA_CHAPTERS.length);
  const heroCtaBannedPatterns = /(grupo|vip|whatsapp|stock|fotos|pedir)/i;

  for (const ch of MEDIA_CHAPTERS) {
    assert.ok(!bannedPatterns.test(ch.title), `Unexpected banned term in title: ${ch.title}`);
    assert.ok(!bannedPatterns.test(ch.tagline), `Unexpected banned term in tagline: ${ch.tagline}`);
    assert.ok(!bannedPatterns.test(ch.inquiryLabel), `Unexpected banned term in CTA: ${ch.inquiryLabel}`);
    assert.ok(!heroCtaBannedPatterns.test(ch.inquiryLabel), `Hero CTA must match product context without group/VIP wording: ${ch.inquiryLabel}`);
    assert.ok(ch.posterPath.startsWith('/src/assets/images/'), `Missing posterPath for ${ch.id}`);
    assert.ok(ch.trackHeightVh >= 160 && ch.trackHeightVh <= 200);
  }

  const editorialBanned =
    /(?:\breal\b|\breais\b|todos os dias|todo o dia|diariamente|\bhoje\b|rodeios|sem rodeios|na caixa|selados|imóveis|oportunidades|curadoria|ecossistema|revendedor autorizado|—|\btu\b|\btua\b|\bteu\b|veres|testas|câmara|\b4K\b|qualidade Pro|documentação limpa|casa dos seus sonhos|condições)/i;

  assert.ok(!editorialBanned.test(PRESENCE_SECTION.title), `Banned term in PRESENCE_SECTION.title: ${PRESENCE_SECTION.title}`);
  assert.ok(!editorialBanned.test(PRESENCE_SECTION.summary), `Banned term in PRESENCE_SECTION.summary: ${PRESENCE_SECTION.summary}`);
  for (const pillar of PRESENCE_PILLARS) {
    assert.ok(!bannedPatterns.test(pillar.title) && !bannedPatterns.test(pillar.description));
    assert.ok(!editorialBanned.test(pillar.title) && !editorialBanned.test(pillar.description), `Banned term in pillar: ${pillar.title}`);
  }
  for (const step of CLOSING_STEPS) {
    assert.ok(!bannedPatterns.test(step.title) && !bannedPatterns.test(step.description));
    assert.ok(!editorialBanned.test(step.title) && !editorialBanned.test(step.description), `Banned term in step: ${step.title}`);
  }
  for (const faq of FAQ_ITEMS) {
    assert.ok(!bannedPatterns.test(faq.question) && !bannedPatterns.test(faq.answer));
    assert.ok(!editorialBanned.test(faq.question) && !editorialBanned.test(faq.answer), `Banned term in faq: ${faq.question}`);
  }

  assert.ok(!bannedPatterns.test(CLOSING_CHAPTER.title));
  assert.ok(!bannedPatterns.test(CLOSING_CHAPTER.description));
  assert.ok(!editorialBanned.test(CLOSING_CHAPTER.title), `Banned term in CLOSING_CHAPTER.title: ${CLOSING_CHAPTER.title}`);
  assert.ok(!editorialBanned.test(CLOSING_CHAPTER.description), `Banned term in CLOSING_CHAPTER.description: ${CLOSING_CHAPTER.description}`);
  assert.equal(BRAND_INFO.whatsappDisplay, '+258 845215325');
  assert.equal(BRAND_INFO.phoneDisplay, '+258 875215325');
});

test('continuous story timeline produces deep overlapping match-cuts without copy collision', async () => {
  const { computeContinuousStoryFrame, getChapterAnchorProgress } = await import('./scrolly');

  // At start: chapter 0 is fully visible, others are transparent
  const startFrame = computeContinuousStoryFrame(0, 5);
  assert.equal(startFrame.activeIndex, 0);
  assert.equal(startFrame.chapters[0].mediaOpacity, 1);
  assert.equal(startFrame.chapters[0].copyOpacity, 1);
  assert.equal(startFrame.chapters[1].mediaOpacity, 0);

  // Exactly at boundary 0.2 (between chapter 0 and 1): velvet silhouette handover with live overlapping motion & zero heavy double-exposure
  const boundaryFrame = computeContinuousStoryFrame(0.2, 5);
  assert.ok(boundaryFrame.activeTransition, 'Expected active optical match-cut at boundary');
  assert.ok(boundaryFrame.activeTransition.outAlpha > 0.18 && boundaryFrame.activeTransition.outAlpha < 0.38);
  assert.ok(boundaryFrame.activeTransition.inAlpha > 0.18 && boundaryFrame.activeTransition.inAlpha < 0.38);
  // Both outgoing and incoming animations are actively moving across the match-cut (no frozen dead stop!)
  assert.ok(boundaryFrame.chapters[0].localProgress > 0.75 && boundaryFrame.chapters[0].localProgress < 0.99);
  assert.ok(boundaryFrame.chapters[1].localProgress > 0.01 && boundaryFrame.chapters[1].localProgress < 0.35);
  assert.equal(boundaryFrame.chapters[0].copyOpacity, 0);
  assert.equal(boundaryFrame.chapters[1].copyOpacity, 0);

  // Anchor points for every chapter land cleanly with full media and copy visibility
  for (let i = 0; i < 5; i++) {
    const anchor = getChapterAnchorProgress(i, 5);
    const frame = computeContinuousStoryFrame(anchor, 5);
    assert.equal(frame.activeIndex, i);
    assert.equal(frame.chapters[i].mediaOpacity, 1);
    assert.equal(frame.chapters[i].copyOpacity, 1);

    // Viaturas (1), Gaming (2), TVs & Portáteis (3) finish their visual animation cleanly
    // (>= 92% progress) and remain 100% solid at 84% before transitioning out
    if (i >= 1 && i <= 3) {
      const seg = 1 / 5;
      const at84 = computeContinuousStoryFrame(i * seg + seg * 0.84, 5);
      assert.equal(at84.activeTransition, null);
      assert.equal(at84.chapters[i].mediaOpacity, 1);
      assert.ok(
        at84.chapters[i].localProgress >= 0.92,
        `Expected chapter ${i} visual near completion at 84%, got ${at84.chapters[i].localProgress}`
      );
    }

    // Subtle extended hold: text must remain 100% readable at 75% and 85% of each segment
    // so the video animation completes gracefully before text fades inside the transition.
    if (i < 4) {
      const seg = 1 / 5;
      const at75 = computeContinuousStoryFrame(i * seg + seg * 0.75, 5);
      const at85 = computeContinuousStoryFrame(i * seg + seg * 0.85, 5);
      assert.equal(at75.chapters[i].copyOpacity, 1);
      assert.equal(at75.chapters[i].titleReveal, 1);
      assert.equal(at75.chapters[i].subtitleOpacity, 1);
      assert.equal(at75.chapters[i].ctaOpacity, 1);
      assert.equal(at85.chapters[i].copyOpacity, 1);
      assert.equal(at85.chapters[i].titleReveal, 1);
      assert.equal(at85.chapters[i].subtitleOpacity, 1);
      assert.equal(at85.chapters[i].ctaOpacity, 1);

      // Inside final transition band (95% of segment), outgoing copy is subtly exiting
      const at95 = computeContinuousStoryFrame(i * seg + seg * 0.95, 5);
      assert.ok(at95.chapters[i].titleReveal > 0 && at95.chapters[i].titleReveal < 0.85);
    }
  }
});

test('adaptive device engine tunes budgets for low-end mobile, mid-tier mobile, and desktop', async () => {
  const {
    buildProgressiveFrameOrder,
    computeAdaptiveBudget,
    FrameBudgetWatchdog,
    getEvictableChapterIndices,
  } = await import('./deviceTier');

  // Low-end 2GB RAM Android on 3G -> 'lite' tier keeps ALL original 60fps animations & editorial reveals
  // via lightweight 960px target ImageBitmap decoding, strict DPR cap, and native touch scroll
  const budgetAndroid = computeAdaptiveBudget({
    viewportWidth: 360,
    devicePixelRatio: 3,
    isCoarsePointer: true,
    deviceMemoryGb: 2,
    hardwareConcurrency: 4,
    effectiveConnectionType: '3g',
  });
  assert.equal(budgetAndroid.tier, 'lite');
  assert.ok(budgetAndroid.dprCap <= 1.2);
  assert.equal(budgetAndroid.frameStride, 1);
  assert.equal(budgetAndroid.maxDecodeHeight, 960);
  assert.equal(budgetAndroid.useSmoothWheel, false);
  assert.equal(budgetAndroid.enableEditorialReveals, true);
  assert.equal(budgetAndroid.enableFrameBlend, true);

  // Explicit OS Data Saver / 2G -> steps stride to 2 to protect extreme metered connections
  const dataSaverAndroid = computeAdaptiveBudget({
    viewportWidth: 360,
    devicePixelRatio: 2,
    isCoarsePointer: true,
    deviceMemoryGb: 2,
    saveData: true,
    effectiveConnectionType: '2g',
  });
  assert.equal(dataSaverAndroid.frameStride, 2);

  // Flagship mobile on 4G -> 'balanced' tier with full original frames (protected by GPU eviction) and native 120Hz touch scroll
  const flagshipMobile = computeAdaptiveBudget({
    viewportWidth: 390,
    devicePixelRatio: 3,
    isCoarsePointer: true,
    deviceMemoryGb: 6,
    hardwareConcurrency: 6,
    effectiveConnectionType: '4g',
  });
  assert.equal(flagshipMobile.tier, 'balanced');
  assert.equal(flagshipMobile.frameStride, 1);
  assert.equal(flagshipMobile.useSmoothWheel, false);

  // High-end desktop -> 'ultra' tier with full 60fps frames and smooth wheel
  const desktop = computeAdaptiveBudget({
    viewportWidth: 1440,
    devicePixelRatio: 2,
    isCoarsePointer: false,
    deviceMemoryGb: 16,
    hardwareConcurrency: 8,
    effectiveConnectionType: '4g',
  });
  assert.equal(desktop.tier, 'ultra');
  assert.equal(desktop.frameStride, 1);
  assert.equal(desktop.useSmoothWheel, true);

  // 2-pass progressive keyframe ordering prioritizes frame 0, last frame, then coarse keyframes
  const order = buildProgressiveFrameOrder(60, 3, 12);
  assert.equal(order[0], 0);
  assert.equal(order[1], 59);
  assert.equal(order[2], 12);
  assert.equal(new Set(order).size, order.length);
  assert.ok(order.length <= 22);

  // Sliding-window eviction releases chapters beyond retention radius
  assert.deepEqual(getEvictableChapterIndices(0, 5, 1), [2, 3, 4]);
  assert.deepEqual(getEvictableChapterIndices(2, 5, 1), [0, 4]);

  // Watchdog ignores idle jumps (>140ms) and downgrades only on sustained slow frames
  const watchdog = new FrameBudgetWatchdog(28, 3);
  assert.equal(watchdog.recordFrameDelta(500), false);
  assert.equal(watchdog.recordFrameDelta(35), false);
  assert.equal(watchdog.recordFrameDelta(34), false);
  assert.equal(watchdog.recordFrameDelta(36), true);
  assert.equal(watchdog.hasDowngraded(), true);
});

test('responsive 60fps scroll tracking stays glued to user scroll in both directions across 60Hz and 120Hz', async () => {
  const { stepResponsiveScrollProgress } = await import('./scrolly');

  // Scrolling DOWN 0 -> 0.5 catches up swiftly within ~0.25s (zero sluggish velocity cap)
  let down60 = 0;
  for (let i = 0; i < 15; i++) {
    down60 = stepResponsiveScrollProgress(down60, 0.5, { dtSec: 1 / 60, responsiveness: 22 });
  }
  assert.ok(down60 > 0.49, `Expected snappy 60fps forward tracking (>0.49 in 0.25s), got ${down60}`);

  // Scrolling UP 0.5 -> 0 responds symmetrically and cleanly
  let up60 = 0.5;
  for (let i = 0; i < 15; i++) {
    up60 = stepResponsiveScrollProgress(up60, 0, { dtSec: 1 / 60, responsiveness: 22 });
  }
  assert.ok(up60 < 0.01, `Expected snappy 60fps upward tracking (<0.01 in 0.25s), got ${up60}`);

  // 120Hz matches 60Hz closely on frame-rate-independent dt
  let down120 = 0;
  for (let i = 0; i < 30; i++) {
    down120 = stepResponsiveScrollProgress(down120, 0.5, { dtSec: 1 / 120, responsiveness: 22 });
  }
  assert.ok(Math.abs(down120 - down60) < 0.005);
});

test('inter-chapter match-cuts assign 4 distinct optical camera signatures with energy-preserving midpoints', async () => {
  const { computeContinuousStoryFrame } = await import('./scrolly');

  const expectedKinds = [
    'orbital-lens-blend',
    'velocity-light-sweep',
    'dolly-pullback-match',
    'architectural-tilt-rise',
  ] as const;
  for (let b = 0; b < 4; b++) {
    const boundary = (b + 1) * 0.2;
    const frame = computeContinuousStoryFrame(boundary, 5);
    assert.ok(frame.activeTransition, `Expected active match-cut at boundary ${boundary}`);
    assert.equal(frame.activeTransition.fromIndex, b);
    assert.equal(frame.activeTransition.toIndex, b + 1);
    assert.equal(frame.activeTransition.kind, expectedKinds[b]);
    assert.ok(
      Math.abs(frame.activeTransition.progress - 0.5) < 0.01,
      `Expected ~0.5 midpoint progress at boundary ${boundary}`
    );
    assert.ok(
      frame.activeTransition.midpointPeak > 0.99,
      `Expected optical midpointPeak near 1.0 at boundary ${boundary}`
    );
  }

  // Settled chapter midpoints have null activeTransition and full staggered copy visibility
  const mid = computeContinuousStoryFrame(0.5, 5);
  assert.equal(mid.activeTransition, null);
  assert.equal(mid.chapters[2].badgeOpacity, 1);
  assert.equal(mid.chapters[2].titleReveal, 1);
  assert.equal(mid.chapters[2].ctaOpacity, 1);
  assert.equal(mid.chapters[2].copyShiftX, 0);
  assert.equal(mid.chapters[2].copyScale, 1);
});

test('computeChapterTextKinematics produces distinct motion signatures per chapter and settles cleanly', async () => {
  const { computeContinuousStoryFrame, computeChapterTextKinematics } = await import('./scrolly');

  // Settled anchor resolves strictly to identity (zero rotation, zero skew, zero bottom clip)
  const mid = computeContinuousStoryFrame(0.5, 5);
  const settled = computeChapterTextKinematics(2, mid.chapters[2]);
  assert.equal(settled.rotateDeg, 0);
  assert.equal(settled.skewXDeg, 0);
  assert.equal(settled.clipBottomPct, 0);
  assert.equal(settled.titleClipPath, 'none');

  // 01 Smartphones exits with clockwise orbital twist
  const ch0Exit = { ...mid.chapters[0], exitCopy: 0.4, enterCopy: 1, titleReveal: 0.4 };
  const k0 = computeChapterTextKinematics(0, ch0Exit);
  assert.ok(k0.rotateDeg > 1.2, `Expected clockwise orbital exit twist on ch 01, got ${k0.rotateDeg}`);

  // 02 Viaturas exits with forward automotive skew whip
  const ch1Exit = { ...mid.chapters[1], exitCopy: 0.35, enterCopy: 1, titleReveal: 0.35 };
  const k1 = computeChapterTextKinematics(1, ch1Exit);
  assert.ok(k1.skewXDeg > 2.5, `Expected automotive skew whip on ch 02, got ${k1.skewXDeg}`);

  // 05 Casas enters with architectural bottom-up clip-path unmask
  const ch4Enter = { ...mid.chapters[4], enterCopy: 0.3, exitCopy: 1, titleReveal: 0.3 };
  const k4 = computeChapterTextKinematics(4, ch4Enter);
  assert.ok(k4.clipBottomPct > 60, `Expected bottom clip unmask on ch 05 entry, got ${k4.clipBottomPct}`);
  assert.match(k4.titleClipPath, /^inset\(0% 0% \d+\.\d% 0%\)$/);

  // Reduced motion eliminates all rotation, skew, and clip-path
  const reduced = computeChapterTextKinematics(4, ch4Enter, { reducedMotion: true });
  assert.equal(reduced.rotateDeg, 0);
  assert.equal(reduced.skewXDeg, 0);
  assert.equal(reduced.clipBottomPct, 0);
  assert.equal(reduced.titleClipPath, 'none');
});

test('preventTextOrphan binds Portuguese tail words to eliminate lonely single-word line breaks', async () => {
  const { preventTextOrphan } = await import('./typography');

  const smartphoneTagline = preventTextOrphan('Originais, prontos para ver e testar na nossa loja.');
  assert.equal(smartphoneTagline, 'Originais, prontos para ver e testar na\u00A0nossa\u00A0loja.');

  const stepOne = preventTextOrphan('Acompanhe o Grupo VIP ou diga no WhatsApp o que procura.');
  assert.equal(stepOne, 'Acompanhe o Grupo VIP ou diga no WhatsApp o\u00A0que\u00A0procura.');

  const stepTwo = preventTextOrphan('Receba fotos e vídeos do momento com o valor fechado.');
  assert.equal(stepTwo, 'Receba fotos e vídeos do momento com o valor\u00A0fechado.');

  // Short 2-word phrases remain untouched
  assert.equal(preventTextOrphan('Loja Física'), 'Loja Física');
});

test('computeCasasParallaxZoom produces subtle zoom-in/out bell curve and smooth parallax within lossless bounds', async () => {
  const { computeCasasParallaxZoom } = await import('./scrolly');

  const start = computeCasasParallaxZoom(0, 844, false);
  const mid = computeCasasParallaxZoom(0.5, 844, false);
  const end = computeCasasParallaxZoom(1, 844, false);

  assert.equal(start.scale, 1);
  assert.ok(mid.scale > 1.02 && mid.scale <= 1.035, `Expected subtle zoom peak (~1.032), got ${mid.scale}`);
  assert.ok(Math.abs(end.scale - 1) < 0.0001, `Expected zoom-out back to 1.0, got ${end.scale}`);

  // Smooth upward parallax progression as scroll moves 0 -> 0.5 -> 1
  assert.ok(start.parallaxY > 0 && Math.abs(mid.parallaxY) < 0.001 && end.parallaxY < 0);
  assert.ok(Math.abs(start.parallaxY) < 16, `Expected subtle parallax amplitude, got ${start.parallaxY}`);

  // Reduced motion freezes scale and parallax cleanly
  const reduced = computeCasasParallaxZoom(0.5, 844, true);
  assert.equal(reduced.scale, 1);
  assert.equal(reduced.parallaxY, 0);
});

test('computeShowcaseExitCurtainState keeps Casas fully visible until white sheet enters and staggers exit smoothly', async () => {
  const { computeShowcaseExitCurtainState } = await import('./scrolly');

  // Before the white sheet enters (curtainProgress = 0): zero premature fadeout
  const idle = computeShowcaseExitCurtainState(0, false, false);
  assert.equal(idle.hudOpacity, 1);
  assert.equal(idle.ctaOpacity, 1);
  assert.equal(idle.subtitleOpacity, 1);
  assert.equal(idle.titleOpacity, 1);
  assert.equal(idle.mediaScale, 1);
  assert.equal(idle.veilOpacity, 0);
  assert.equal(idle.allowPointerEvents, true);

  // Early rise (0.2): bottom cue has cleared, CTA mostly faded, subtitle & title still exiting smoothly
  const early = computeShowcaseExitCurtainState(0.2, false, false);
  assert.equal(early.hudOpacity, 0);
  assert.ok(early.ctaOpacity < early.subtitleOpacity && early.subtitleOpacity < early.titleOpacity);
  assert.ok(early.titleOpacity > 0.65);
  assert.ok(early.titleShiftY < 0);
  assert.ok(early.mediaScale < 1 && early.mediaScale > 0.96);
  assert.equal(early.allowPointerEvents, false);

  // Mid rise (0.5): all Casas text has cleanly finished exiting ahead of the white rounded edge
  const mid = computeShowcaseExitCurtainState(0.5, false, false);
  assert.equal(mid.ctaOpacity, 0);
  assert.equal(mid.subtitleOpacity, 0);
  assert.equal(mid.titleOpacity, 0);
  assert.ok(mid.veilOpacity > 0.4);

  // Full arrival (1.0): maximum depth recession & obsidian shadow veil behind white sheet
  const done = computeShowcaseExitCurtainState(1, false, false);
  assert.ok(Math.abs(done.mediaScale - 0.955) < 0.001);
  assert.ok(Math.abs(done.veilOpacity - 0.68) < 0.001);

  // Reduced motion eliminates scale/translation shifts
  const reduced = computeShowcaseExitCurtainState(0.2, true, false);
  assert.equal(reduced.mediaScale, 1);
  assert.equal(reduced.titleShiftY, 0);
  assert.equal(reduced.ctaShiftY, 0);
});

test('stepSpring1D stays stable across frame spikes and converges consistently at 30/60/120Hz', async () => {
  const { stepSpring1D } = await import('./scrolly');

  const runSim = (hz: number, durationSec: number) => {
    const dt = 1 / hz;
    const steps = Math.round(durationSec * hz);
    let s = { value: 0, velocity: 0 };
    for (let i = 0; i < steps; i++) {
      s = stepSpring1D(s, { target: 1, stiffness: 290, damping: 24, dtSec: dt });
    }
    return s;
  };

  const s30 = runSim(30, 0.45);
  const s60 = runSim(60, 0.45);
  const s120 = runSim(120, 0.45);

  assert.ok(s60.value > 0.9 && s60.value < 1.15, `Expected settled spring value, got ${s60.value}`);
  assert.ok(Math.abs(s30.value - s120.value) < 0.025, `Expected 30Hz/120Hz parity, got ${s30.value} vs ${s120.value}`);
  assert.ok(Math.abs(s60.value - s120.value) < 0.015, `Expected 60Hz/120Hz parity, got ${s60.value} vs ${s120.value}`);

  // Huge 250ms stall frame stays strictly bounded (zero explosion)
  const spike = stepSpring1D(
    { value: 0, velocity: 0 },
    { target: 1, stiffness: 290, damping: 24, dtSec: 0.25 }
  );
  assert.ok(Number.isFinite(spike.value) && spike.value > 0 && spike.value < 0.6);
});

test('classifyWheelInput, keyboard scroll math, and getScrollPhysicsProfile tailor physics per input device', async () => {
  const {
    classifyWheelInput,
    isScrollNavigationKey,
    computeKeyboardScrollDelta,
    getScrollPhysicsProfile,
  } = await import('./scrolly');

  // Discrete notched mouse wheel signatures
  assert.equal(classifyWheelInput(100, 0, 0, 120), 'mouse-wheel');
  assert.equal(classifyWheelInput(-120, 0, 0, 90), 'mouse-wheel');
  assert.equal(classifyWheelInput(3, 0, 1, 140), 'mouse-wheel'); // DOM_DELTA_LINE
  assert.equal(classifyWheelInput(1, 0, 2, 180), 'mouse-wheel'); // DOM_DELTA_PAGE
  assert.equal(classifyWheelInput(53, 0, 0, 80), 'mouse-wheel'); // sparse stepped click
  assert.equal(classifyWheelInput(66.6667, 0, 0, 110), 'mouse-wheel'); // Windows 150% DPR / mobile zoom wheel click
  assert.equal(classifyWheelInput(133.3333, 0, 0, 85), 'mouse-wheel'); // DevTools 75%-zoom mobile view wheel click

  // Precision trackpad / inertial glide signatures
  assert.equal(classifyWheelInput(14, 0, 0, 16), 'trackpad');
  assert.equal(classifyWheelInput(22.5, 0, 0, 16), 'trackpad'); // sub-pixel delta
  assert.equal(classifyWheelInput(48, 8, 0, 16), 'trackpad'); // 2-axis diagonal gesture
  assert.equal(classifyWheelInput(62, 0, 0, 14), 'trackpad'); // rapid inertial stream

  // Keyboard navigation detection skips editable inputs
  assert.equal(isScrollNavigationKey('ArrowDown', 'BODY', false), true);
  assert.equal(isScrollNavigationKey('PageDown', 'DIV', false), true);
  assert.equal(isScrollNavigationKey(' ', 'BODY', false), true);
  assert.equal(isScrollNavigationKey('Home', 'DIV', false), true);
  assert.equal(isScrollNavigationKey('ArrowDown', 'INPUT', false), false);
  assert.equal(isScrollNavigationKey(' ', 'TEXTAREA', false), false);
  assert.equal(isScrollNavigationKey('ArrowUp', 'DIV', true), false);
  assert.equal(isScrollNavigationKey('a', 'BODY', false), false);

  // Keyboard deltas respect viewport bounds and stay crisp
  assert.equal(computeKeyboardScrollDelta('ArrowDown', false, 900, 0, 5000), 131);
  assert.equal(computeKeyboardScrollDelta('ArrowUp', false, 900, 50, 5000), -50);
  assert.equal(computeKeyboardScrollDelta('PageDown', false, 900, 0, 5000), 756);
  assert.equal(computeKeyboardScrollDelta(' ', true, 900, 1000, 5000), -756);
  assert.equal(computeKeyboardScrollDelta('Home', false, 900, 1200, 5000), -1200);
  assert.equal(computeKeyboardScrollDelta('End', false, 900, 1200, 5000), 3800);

  // Distinct physics profiles per modality
  const touchDrag = getScrollPhysicsProfile('touch', { isTouchDragging: true });
  const touchCoast = getScrollPhysicsProfile('touch', { isTouchDragging: false });
  const trackpad = getScrollPhysicsProfile('trackpad');
  const wheelWithLenis = getScrollPhysicsProfile('mouse-wheel', { hasLenis: true });
  const wheelRaw = getScrollPhysicsProfile('mouse-wheel', { hasLenis: false });
  const keyboard = getScrollPhysicsProfile('keyboard');
  const reduced = getScrollPhysicsProfile('mouse-wheel', { hasLenis: true, reducedMotion: true });

  // Active finger drag is tightest (glued 1:1 to thumb)
  assert.ok(touchDrag.storyResponsiveness > touchCoast.storyResponsiveness);
  assert.ok(touchCoast.storyResponsiveness > trackpad.storyResponsiveness);
  assert.equal(touchDrag.useLenisSmoothing, false);
  assert.equal(touchDrag.allowPointerParallax, false);

  // Trackpad skips Lenis so native OS momentum never feels double-damped
  assert.equal(trackpad.useLenisSmoothing, false);
  assert.equal(trackpad.allowPointerParallax, true);

  // Discrete mouse wheel uses Lenis and tunes showcase damper to avoid double lag
  assert.equal(wheelWithLenis.useLenisSmoothing, true);
  assert.ok(wheelWithLenis.storyResponsiveness > wheelRaw.storyResponsiveness);

  // Keyboard has restrained TopBar compression and no pointer parallax
  assert.ok(keyboard.topBarMaxCompress < wheelWithLenis.topBarMaxCompress);
  assert.equal(keyboard.allowPointerParallax, false);
  assert.equal(keyboard.useLenisSmoothing, false);

  // Reduced motion disables Lenis, parallax, and epsilon lag
  assert.equal(reduced.useLenisSmoothing, false);
  assert.equal(reduced.allowPointerParallax, false);
  assert.equal(reduced.epsilon, 0);

  // TopBar elastic bounce: zero held release lock and true underdamped rebound per modality
  const { stepSpring1D } = await import('./scrolly');
  for (const profile of [touchDrag, trackpad, wheelWithLenis, keyboard]) {
    assert.equal(profile.topBarReleaseMs, 0);
    assert.equal(profile.topBarDragReleaseMs, 0);
    const zeta = profile.topBarDamping / (2 * Math.sqrt(profile.topBarStiffness));
    assert.ok(zeta >= 0.38 && zeta <= 0.58, `Expected lively bounce zeta for ${profile.modality}, got ${zeta}`);

    let s = { value: 0, velocity: 21.5 * profile.topBarMaxCompress };
    let maxPos = 0;
    let minNeg = 0;
    for (let i = 0; i < 42; i++) {
      s = stepSpring1D(s, {
        target: 0,
        stiffness: profile.topBarStiffness,
        damping: profile.topBarDamping,
        dtSec: 1 / 60,
      });
      if (s.value > maxPos) maxPos = s.value;
      if (s.value < minNeg) minNeg = s.value;
    }
    assert.ok(maxPos > 0.25 && maxPos < 0.95, `Expected visible bounce peak for ${profile.modality}, got ${maxPos}`);
    assert.ok(minNeg < -0.03, `Expected elastic rebound overshoot for ${profile.modality}, got ${minNeg}`);
    assert.ok(Math.abs(s.value) < 0.03, `Expected clean rest settle for ${profile.modality}, got ${s.value}`);
  }
});

test('MEDIA_BASE_URL, asset URL resolution, and 45-60 frame budget mapping support local and R2/CDN deployments', async () => {
  const {
    MEDIA_BASE_URL,
    mapLogicalToSourceFrameIndex,
    resolveEffectiveFrameCount,
    resolveMediaAssetUrl,
    resolveMediaBaseUrl,
  } = await import('../config/media');

  assert.equal(MEDIA_BASE_URL, '');
  assert.equal(resolveMediaBaseUrl({}), '');
  assert.equal(resolveMediaBaseUrl({ VITE_MEDIA_BASE_URL: '   ' }), '');
  assert.equal(resolveMediaBaseUrl({ VITE_MEDIA_BASE_URL: '/' }), '');
  assert.equal(resolveMediaBaseUrl({ VITE_MEDIA_BASE_URL: '///' }), '');
  assert.equal(
    resolveMediaBaseUrl({ VITE_MEDIA_BASE_URL: 'https://cdn.justino.co.mz///' }),
    'https://cdn.justino.co.mz'
  );

  assert.equal(
    resolveMediaAssetUrl('/frames/smartphones/manifest.json', ''),
    '/frames/smartphones/manifest.json'
  );
  assert.equal(
    resolveMediaAssetUrl('/frames/smartphones/manifest.json', '/'),
    '/frames/smartphones/manifest.json'
  );
  assert.equal(
    resolveMediaAssetUrl('//frames/smartphones/manifest.json', '///'),
    '/frames/smartphones/manifest.json'
  );
  assert.equal(
    resolveMediaAssetUrl('frames/gaming', 'https://r2.justino.co.mz/'),
    'https://r2.justino.co.mz/frames/gaming'
  );
  assert.equal(
    resolveMediaAssetUrl('https://other.cdn/poster.webp', 'https://r2.justino.co.mz'),
    'https://other.cdn/poster.webp'
  );

  assert.equal(resolveEffectiveFrameCount(160, 54), 54);
  assert.equal(resolveEffectiveFrameCount(45, 60), 45);
  assert.equal(resolveEffectiveFrameCount(0, 60), 0);
  assert.equal(mapLogicalToSourceFrameIndex(0, 54, 160), 0);
  assert.equal(mapLogicalToSourceFrameIndex(53, 54, 160), 159);
  assert.equal(mapLogicalToSourceFrameIndex(0, 48, 75), 0);
  assert.equal(mapLogicalToSourceFrameIndex(47, 48, 75), 74);

  for (const ch of MEDIA_CHAPTERS) {
    assert.ok(
      typeof ch.targetFrames === 'number' && ch.targetFrames >= 45 && ch.targetFrames <= 60,
      `Expected optimized targetFrames in [45, 60] for ${ch.id}, got ${ch.targetFrames}`
    );
  }
});

test('computeRailEdgeFades smoothly shows lateral shadows only where carousel overflow exists', async () => {
  const { computeRailEdgeFades } = await import('./scrolly');

  // No overflow (desktop grid)
  assert.deepEqual(computeRailEdgeFades(0, 900, 900), { left: 0, right: 0 });
  assert.deepEqual(computeRailEdgeFades(0, 904, 900), { left: 0, right: 0 });

  // Overflow at start: right edge shaded, left edge crisp
  assert.deepEqual(computeRailEdgeFades(0, 1000, 390), { left: 0, right: 1 });

  // Mid-scroll: both sides shaded
  assert.deepEqual(computeRailEdgeFades(300, 1000, 390), { left: 1, right: 1 });

  // Partial ramp at 14px from start
  assert.deepEqual(computeRailEdgeFades(14, 1000, 390, 28), { left: 0.5, right: 1 });

  // Overflow at end: left edge shaded, right edge crisp
  assert.deepEqual(computeRailEdgeFades(610, 1000, 390), { left: 1, right: 0 });
});

test('computeMobilePortraitDrawRect prevents horizontal bleeding on tall phones and vertical clipping on portrait tablets', async () => {
  const { computeMobilePortraitDrawRect } = await import('./scrolly');

  // Tall modern phone (390x844, 9:19.5) with 9:16 portrait video (720x1280)
  const tallPhone = computeMobilePortraitDrawRect(720, 1280, 390, 844, {
    verticalBias: 0.36,
    liftRatio: -0.055,
  });
  assert.equal(Math.round(tallPhone.dw), 390);
  assert.equal(Math.round(tallPhone.dx), 0);
  assert.ok(tallPhone.dh < 844, `Expected mobile frame height (${tallPhone.dh}) <= viewport height`);

  // Extra-tall Android phone (412x915, 9:20)
  const androidTall = computeMobilePortraitDrawRect(720, 1280, 412, 915);
  assert.equal(Math.round(androidTall.dw), 412);
  assert.equal(Math.round(androidTall.dx), 0);

  // Compact 9:16 phone (375x667)
  const compactPhone = computeMobilePortraitDrawRect(720, 1280, 375, 667);
  assert.equal(Math.round(compactPhone.dw), 375);
  assert.equal(Math.round(compactPhone.dh), 667);

  // Portrait tablet (768x1024, 3:4): capped to height and centered horizontally
  const tablet = computeMobilePortraitDrawRect(720, 1280, 768, 1024);
  assert.equal(Math.round(tablet.dh), 1024);
  assert.equal(Math.round(tablet.dw), 576);
  assert.equal(Math.round(tablet.dx), 96);
});

test('computeDirectShowcaseProgress maps native scrollY directly to story and exit curtain with zero desync', async () => {
  const { computeDirectShowcaseProgress } = await import('./scrolly');
  const { computeAdaptiveBudget } = await import('./deviceTier');

  // At top of track
  assert.deepEqual(computeDirectShowcaseProgress(0, 0, 4400, 844), {
    storyProgress: 0,
    curtainProgress: 0,
  });

  // Halfway through story chapters (01-05): curtain remains strictly 0
  assert.deepEqual(computeDirectShowcaseProgress(2200, 0, 4400, 844), {
    storyProgress: 0.5,
    curtainProgress: 0,
  });

  // Exactly when white editorial curtain enters
  assert.deepEqual(computeDirectShowcaseProgress(4400, 0, 4400, 844), {
    storyProgress: 1,
    curtainProgress: 0,
  });

  // Halfway through rising white curtain
  const midCurtain = computeDirectShowcaseProgress(4400 + 422, 0, 4400, 844);
  assert.equal(midCurtain.storyProgress, 1);
  assert.equal(midCurtain.curtainProgress, 0.5);

  // Past end of showcase track: clamped cleanly to [1, 1]
  assert.deepEqual(computeDirectShowcaseProgress(9000, 0, 4400, 844), {
    storyProgress: 1,
    curtainProgress: 1,
  });

  // Mobile/tablet viewports (<1024px) never enable smooth-wheel libraries, even in DevTools mobile emulation
  const mobileDevTools = computeAdaptiveBudget({
    viewportWidth: 390,
    devicePixelRatio: 3,
    isCoarsePointer: false,
    deviceMemoryGb: 8,
    hardwareConcurrency: 8,
  });
  assert.equal(mobileDevTools.useSmoothWheel, false);
  assert.ok(mobileDevTools.dprCap <= 1.5);
  assert.ok(mobileDevTools.maxDecodeHeight <= 960);
});

test('computeDirectShowcaseProgress stays locked to rising editorial sheet when mobile URL bar expands viewportHeight', async () => {
  const { computeDirectShowcaseProgress, computeContinuousStoryFrame } = await import('./scrolly');

  // Stage is 100svh = 780px, storyDistance = 3900px, editorial top = 4680px.
  // When mobile URL bar hides, live viewportHeight expands to 880px -> editorial enters viewport at scrollY = 3800px.
  const beforeEnter = computeDirectShowcaseProgress(3799, 0, 3900, 780, 880);
  assert.equal(beforeEnter.curtainProgress, 0);
  assert.ok(beforeEnter.storyProgress > 0.99);

  const atEnter = computeDirectShowcaseProgress(3800, 0, 3900, 780, 880);
  assert.equal(atEnter.storyProgress, 1);
  assert.equal(atEnter.curtainProgress, 0);

  const midRise = computeDirectShowcaseProgress(3800 + 440, 0, 3900, 780, 880);
  assert.equal(midRise.storyProgress, 1);
  assert.equal(midRise.curtainProgress, 0.5);

  const fullCover = computeDirectShowcaseProgress(4680, 0, 3900, 780, 880);
  assert.equal(fullCover.storyProgress, 1);
  assert.equal(fullCover.curtainProgress, 1);

  // Chapter transition boundaries have smooth 0->1->0 midpointPeak and monotonic alpha handoff (zero snap)
  const boundaries = [0.2, 0.4, 0.6, 0.8];
  for (let b = 0; b < boundaries.length; b++) {
    const half = b >= 1 ? 0.2 * 0.14 : 0.2 * 0.24;
    const justIn = computeContinuousStoryFrame(boundaries[b] - half + 0.0005, 5).activeTransition;
    const mid = computeContinuousStoryFrame(boundaries[b], 5).activeTransition;
    const justOut = computeContinuousStoryFrame(boundaries[b] + half - 0.0005, 5).activeTransition;
    assert.ok(justIn && mid && justOut, `Expected activeTransition across boundary ${b}`);
    assert.ok(justIn.midpointPeak < 0.05, `Expected smooth start midpointPeak, got ${justIn.midpointPeak}`);
    assert.ok(mid.midpointPeak > 0.95, `Expected full midpointPeak at center, got ${mid.midpointPeak}`);
    assert.ok(justOut.midpointPeak < 0.05, `Expected smooth end midpointPeak, got ${justOut.midpointPeak}`);
    assert.ok(justIn.outAlpha > 0.95 && justIn.inAlpha === 0);
    assert.ok(justOut.outAlpha === 0 && justOut.inAlpha > 0.95);
  }
});

test('computeSubFrameBlend crossfades strictly inside (0.04, 0.96) and MovingAverageFrameGuard trips above 16ms', async () => {
  const { computeSubFrameBlend, stepResponsiveScrollProgress } = await import('./scrolly');
  const { MovingAverageFrameGuard } = await import('./deviceTier');

  // Exact integer frame & deadzone <= 0.04 -> no crossfade (blend = 0)
  assert.deepEqual(computeSubFrameBlend(0, 11), { i0: 0, i1: 0, blend: 0 });
  assert.deepEqual(computeSubFrameBlend(0.003, 11), { i0: 0, i1: 0, blend: 0 }); // pos = 0.03

  // Upper deadzone >= 0.96 -> snaps to next integer frame (blend = 0)
  assert.deepEqual(computeSubFrameBlend(0.097, 11), { i0: 1, i1: 1, blend: 0 }); // pos = 0.97

  // Mid-range crossfade (0.04 < frac < 0.96) -> blends i0 -> i1 cleanly
  const mid = computeSubFrameBlend(0.05, 11); // pos = 0.5
  assert.equal(mid.i0, 0);
  assert.equal(mid.i1, 1);
  assert.ok(Math.abs(mid.blend - 0.5) < 0.0001);

  // End boundary
  assert.deepEqual(computeSubFrameBlend(1, 11), { i0: 10, i1: 10, blend: 0 });

  // FPS-independent exponential damping parity across 60Hz, 90Hz, and 120Hz (stiffness 16)
  const sim = (hz: number) => {
    let p = 0;
    const steps = Math.round(hz * 0.2);
    for (let i = 0; i < steps; i++) {
      p = stepResponsiveScrollProgress(p, 0.5, { dtSec: 1 / hz, responsiveness: 16, epsilon: 0.0001 });
    }
    return p;
  };
  const p60 = sim(60);
  const p90 = sim(90);
  const p120 = sim(120);
  assert.ok(Math.abs(p60 - p120) < 0.002, `Expected 60Hz/120Hz parity, got ${p60} vs ${p120}`);
  assert.ok(Math.abs(p90 - p120) < 0.002, `Expected 90Hz/120Hz parity, got ${p90} vs ${p120}`);

  // MovingAverageFrameGuard stays untripped at 120Hz (8.3ms) and 60Hz (14ms), ignores tab pauses (>120ms),
  // and trips automatically if average frame delta stays above 16ms on weak mobile GPUs
  const guard = new MovingAverageFrameGuard(16, 0.2, 8);
  assert.equal(guard.record(500), false); // idle pause ignored
  for (let i = 0; i < 12; i++) {
    assert.equal(guard.record(8.33), false);
  }
  assert.equal(guard.isTripped(), false);

  const slowGuard = new MovingAverageFrameGuard(16, 0.25, 6);
  let tripped = false;
  for (let i = 0; i < 12; i++) {
    if (slowGuard.record(22)) {
      tripped = true;
      break;
    }
  }
  assert.equal(tripped, true);
  assert.equal(slowGuard.isTripped(), true);
});

test('resolveHysteresisChapterIndex suppresses micro-oscillation strobing across chapter seams while allowing clean crossings and jumps', async () => {
  const { resolveHysteresisChapterIndex } = await import('./scrolly');

  // Staying on chapter 0: ±0.5px–1px micro-tremors around 0.20 (within ±0.008 deadband) never strobe to 1
  let active = 0;
  for (const p of [0.199, 0.2005, 0.1995, 0.202, 0.205, 0.2079, 0.1998]) {
    active = resolveHysteresisChapterIndex(p, active, 5);
    assert.equal(active, 0, `Expected chapter 0 to hold across micro-tremor at p=${p}`);
  }

  // Crossing beyond 0.20 + 0.008 advances cleanly to chapter 1
  active = resolveHysteresisChapterIndex(0.2085, active, 5);
  assert.equal(active, 1);

  // Once on chapter 1: micro-tremors back across 0.20 down to 0.1921 stay locked on chapter 1
  for (const p of [0.201, 0.1995, 0.2002, 0.195, 0.1921]) {
    active = resolveHysteresisChapterIndex(p, active, 5);
    assert.equal(active, 1, `Expected chapter 1 to hold across micro-tremor at p=${p}`);
  }

  // Crossing below 0.20 - 0.008 steps back cleanly to chapter 0
  active = resolveHysteresisChapterIndex(0.1915, active, 5);
  assert.equal(active, 0);

  // Large anchor jumps snap immediately without deadband lag
  assert.equal(resolveHysteresisChapterIndex(0.85, 0, 5), 4);
  assert.equal(resolveHysteresisChapterIndex(0.05, 4, 5), 0);
});
