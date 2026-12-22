import { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  MapPin,
  MessageCircle,
  Plus,
  Store,
  Users,
  type LucideIcon,
} from 'lucide-react';
import {
  CLOSING_STEPS,
  FAQ_ITEMS,
  MEDIA_CHAPTERS,
  PRESENCE_PILLARS,
  PRESENCE_SECTION,
  type ChapterId,
} from '../data/chapters';
import { preventTextOrphan } from '../utils/typography';

interface EditorialSectionsProps {
  enableReveals?: boolean;
  activeIndex?: number;
  onSelectChapter?: (chapterId: ChapterId) => void;
  onSelectCategory?: (index: number) => void;
}

const SECONDARY_PILLAR_ICONS: readonly LucideIcon[] = [Users, MessageCircle];

function renderAnchorBody(
  text: string,
  anchor: string,
  surface: 'light' | 'dark',
  nowrapAnchor = false
) {
  const idx = anchor ? text.indexOf(anchor) : -1;
  if (idx === -1) return preventTextOrphan(text);
  const before = text.slice(0, idx);
  const after = text.slice(idx + anchor.length);
  const focusClass = [
    'font-medium',
    surface === 'dark' ? 'text-[#F8F8F6]' : 'text-[#0D0E10]',
    nowrapAnchor ? 'whitespace-nowrap' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <>
      {before}
      <span className={focusClass}>{anchor}</span>
      {after ? preventTextOrphan(after) : null}
    </>
  );
}

const PRESENCE_SUMMARY_ANCHOR = 'quem responde pelo produto';

const PILLAR_COMPACT_COPY: Record<string, string> = {
  'loja-fisica':
    'Existimos fora da internet. Se precisar de conferir o artigo ou tratar de suporte depois da compra, tem morada certa onde ir.',
  'grupo-vip':
    'Eletrodomésticos e stock novo a bom preço, antes de esgotar.',
  'atendimento-humano':
    'Sem intermediários. Feche direto com a nossa equipa.',
};

const PILLAR_BODY_ANCHORS: Record<string, { text: string; nowrap?: boolean }> = {
  'loja-fisica': { text: 'tem morada certa onde ir' },
  'grupo-vip': { text: 'bom preço', nowrap: true },
  'atendimento-humano': { text: 'a nossa equipa', nowrap: true },
};

const STEP_BODY_ANCHORS: readonly string[] = [
  'o melhor valor',
  'o preço final fechado',
  'depois de testar',
];

const FAQ_ANSWER_OVERRIDES: Record<string, string> = {
  'loja-fisica':
    'Trabalhamos com loja física na Cidade de Maputo e pagamento após verificação também na Matola. Em caso de dúvida ou assistência, responde sempre a mesma equipa.',
};

const FAQ_BODY_ANCHORS: Record<string, string> = {
  'loja-fisica': 'pagamento após verificação',
  precos: 'o valor mais atualizado',
  'mais-produtos': 'garante prioridade',
  'pagamento-entrega': 'paga no ato da entrega',
};

/**
 * High-contrast Studio White (#F8F8F6) editorial block sandwiched cleanly
 * between dark Chapter 05 (Casas) and dark Chapter 06 (Contacto).
 * Four distinct structural patterns to eliminate card/carousel repetition:
 *  1. Quem somos: Asymmetric 1+2 Bento Grid
 *  2. Como funciona: Open Vertical Timeline with scroll-linked progress track
 *  3. Categorias: Single Compact Horizontal Chip Rail with right fade
 *  4. Dúvidas frequentes: Minimal Hairline Accordion with active surface lift
 */
export const EditorialSections = memo(function EditorialSections({
  enableReveals = true,
  activeIndex = 0,
  onSelectChapter,
  onSelectCategory,
}: EditorialSectionsProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const darkCardRef = useRef<HTMLElement | null>(null);
  const timelineRef = useRef<HTMLOListElement | null>(null);
  const timelineFillRef = useRef<HTMLDivElement | null>(null);
  const dotRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const stepRowRefs = useRef<Array<HTMLLIElement | null>>([]);
  const stepLabelRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const lastReachedMaskRef = useRef<number>(-1);
  const lastScaleYRef = useRef<number>(-1);

  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);
  const [timelineMetrics, setTimelineMetrics] = useState<{
    top: number;
    height: number;
  }>({
    top: 9,
    height: 0,
  });

  const handleSelectCategory = useCallback(
    (chapterId: ChapterId, index: number) => {
      if (onSelectCategory) {
        onSelectCategory(index);
        return;
      }
      if (onSelectChapter) {
        onSelectChapter(chapterId);
        return;
      }
      document.getElementById(chapterId)?.scrollIntoView({ behavior: 'smooth' });
    },
    [onSelectCategory, onSelectChapter]
  );

  // Eager one-shot IntersectionObserver per section: reveals smoothly right as each section enters
  // the viewport (and immediately for any section already above/inside the viewport on fast scroll or anchor jump).
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;

    const sections = Array.from(root.querySelectorAll<HTMLElement>('.ed-section'));
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (!enableReveals || prefersReducedMotion || typeof IntersectionObserver === 'undefined') {
      sections.forEach((sec) => {
        sec.dataset.revealed = 'true';
      });
      return;
    }

    const revealIfInOrAboveViewport = (sec: HTMLElement) => {
      const rect = sec.getBoundingClientRect();
      if (rect.top <= window.innerHeight * 0.94) {
        sec.dataset.revealed = 'true';
        return true;
      }
      return false;
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const target = entry.target as HTMLElement;
          if (entry.isIntersecting || entry.boundingClientRect.top <= window.innerHeight * 0.94) {
            target.dataset.revealed = 'true';
            observer.unobserve(target);
          }
        }
      },
      { rootMargin: '0px 0px -6% 0px', threshold: 0.01 }
    );

    sections.forEach((sec) => {
      if (sec.dataset.revealed === 'true') return;
      if (!revealIfInOrAboveViewport(sec)) {
        observer.observe(sec);
      }
    });
    return () => observer.disconnect();
  }, [enableReveals]);

  // Measure exact dot centers via layout offsets (immune to reveal CSS transforms)
  // & update subtle scroll-driven timeline fill (respects prefers-reduced-motion)
  useEffect(() => {
    const listEl = timelineRef.current;
    if (!listEl) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let latestTop = 9;
    let latestHeight = 0;
    let latestThresholds = [0, 0.5, 1];

    const getOffsetTopInList = (el: HTMLElement, ancestor: HTMLElement): number => {
      let top = 0;
      let curr: HTMLElement | null = el;
      while (curr && curr !== ancestor) {
        top += curr.offsetTop;
        curr = curr.offsetParent as HTMLElement | null;
      }
      return top;
    };

    const applyTimelineVisuals = (clamped: number) => {
      if (timelineFillRef.current && Math.abs(clamped - lastScaleYRef.current) > 0.001) {
        lastScaleYRef.current = clamped;
        timelineFillRef.current.style.transform = `scaleY(${clamped.toFixed(4)})`;
      }

      // Update dot and index reached styling directly in DOM only when a discrete threshold flips (0 React re-renders)
      let mask = 0;
      for (let i = 0; i < latestThresholds.length; i++) {
        const threshold = latestThresholds[i] ?? i / 2;
        if (i === 0 || clamped >= threshold - 0.04) {
          mask |= 1 << i;
        }
      }
      if (mask === lastReachedMaskRef.current) return;
      lastReachedMaskRef.current = mask;

      for (let i = 0; i < latestThresholds.length; i++) {
        const isReached = (mask & (1 << i)) !== 0;
        const dot = dotRefs.current[i];
        if (dot) {
          dot.dataset.reached = isReached ? 'true' : 'false';
          dot.classList.toggle('bg-[#0D0E10]', isReached);
          dot.classList.toggle('border', isReached);
          dot.classList.toggle('border-[#0D0E10]', isReached);
          dot.classList.toggle('scale-125', isReached);
          dot.classList.toggle('bg-[#F8F8F6]', !isReached);
          dot.classList.toggle('border-[1.5px]', !isReached);
          dot.classList.toggle('border-[#0D0E10]/35', !isReached);
          dot.classList.toggle('scale-100', !isReached);
        }
        const row = stepRowRefs.current[i];
        if (row) {
          row.dataset.stepReached = isReached ? 'true' : 'false';
        }
        const label = stepLabelRefs.current[i];
        if (label) {
          label.classList.toggle('font-medium', isReached);
          label.classList.toggle('text-[#0D0E10]', isReached);
          label.classList.toggle('font-normal', !isReached);
          label.classList.toggle('text-[#525660]', !isReached);
        }
      }
    };

    const measure = () => {
      const dots = dotRefs.current.filter((d): d is HTMLSpanElement => d !== null);
      if (dots.length < 2) return;
      const centers = dots.map((dot) => getOffsetTopInList(dot, listEl) + dot.offsetHeight * 0.5);
      const top = centers[0];
      const height = Math.max(0, centers[centers.length - 1] - top);
      latestThresholds =
        height > 0 ? centers.map((c) => Math.max(0, Math.min(1, (c - top) / height))) : [0, 0.5, 1];
      latestTop = top;
      latestHeight = height;
      setTimelineMetrics((prev) =>
        Math.abs(prev.top - top) < 0.5 && Math.abs(prev.height - height) < 0.5
          ? prev
          : { top, height }
      );
    };

    let rafId = 0;
    let isTimelineNear = false;
    const syncScrollProgress = () => {
      rafId = 0;
      if (prefersReducedMotion) {
        applyTimelineVisuals(1);
        return;
      }

      if (latestHeight <= 0) return;
      const listRect = listEl.getBoundingClientRect();
      const firstCenter = listRect.top + latestTop;
      const triggerY = window.innerHeight * 0.68;
      const raw = (triggerY - firstCenter) / latestHeight;
      const clamped = Math.max(0, Math.min(1, raw));

      applyTimelineVisuals(clamped);

      // Subtle scroll-linked sheen drift on dark Bento Card 01 without React state
      if (darkCardRef.current) {
        const cardRect = darkCardRef.current.getBoundingClientRect();
        const vh = window.innerHeight || 844;
        const p = Math.max(0, Math.min(1, 1 - cardRect.top / vh));
        darkCardRef.current.style.setProperty('--sheen-y', `${(22 + p * 56).toFixed(1)}%`);
      }
    };

    const scheduleSync = () => {
      if (!isTimelineNear || rafId !== 0) return;
      rafId = window.requestAnimationFrame(syncScrollProgress);
    };

    const proximityIo =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            ([entry]) => {
              isTimelineNear = Boolean(entry?.isIntersecting);
              if (isTimelineNear) {
                syncScrollProgress();
              }
            },
            { rootMargin: '60% 0px 60% 0px' }
          )
        : null;
    if (proximityIo) {
      proximityIo.observe(listEl);
    } else {
      isTimelineNear = true;
    }

    measure();
    syncScrollProgress();

    let lastW = window.innerWidth;
    let lastH = window.innerHeight;
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            measure();
            if (isTimelineNear) scheduleSync();
          })
        : null;
    ro?.observe(listEl);

    const handleResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (w === lastW && Math.abs(h - lastH) < 160) return;
      lastW = w;
      lastH = h;
      measure();
      if (isTimelineNear) scheduleSync();
    };

    window.addEventListener('scroll', scheduleSync, { passive: true });
    window.addEventListener('resize', handleResize, { passive: true });

    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      proximityIo?.disconnect();
      ro?.disconnect();
      window.removeEventListener('scroll', scheduleSync);
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  const [featuredPillar, ...secondaryPillars] = PRESENCE_PILLARS;

  return (
    <div
      ref={containerRef}
      data-testid="editorial-light-block"
      className="relative -mt-px w-full bg-[#F8F8F6] text-[#0D0E10] font-editorial-body rounded-t-[28px] rounded-b-[28px] shadow-[0_-14px_36px_rgba(0,0,0,0.42)] overflow-x-clip"
    >
      {/* =====================================================================
          1. QUEM SOMOS (#presenca) — Asymmetric 1+2 Bento Grid
      ===================================================================== */}
      <section
        id="presenca"
        data-testid="section-presenca"
        data-revealed="false"
        className="ed-section relative w-full pt-[92px] pb-12 sm:pt-24 md:pt-28 md:pb-16 scroll-mt-0 overflow-x-clip [contain:layout_style_paint]"
      >
        <div className="max-w-[1440px] w-full mx-auto px-5 sm:px-8 md:px-12 lg:pr-24 box-border">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-12 items-start">
            {/* Editorial Intro Statement */}
            <div className="lg:col-span-5 flex flex-col justify-between">
              <div className="ed-title-in flex items-center justify-between gap-3">
                <p className="font-editorial-body text-[11.5px] font-normal uppercase tracking-[0.14em] text-[#525660] antialiased">
                  {PRESENCE_SECTION.kicker}
                </p>
                <span className="inline-flex items-center gap-1.5 text-[11.5px] font-normal tabular-nums text-[#525660] whitespace-nowrap antialiased">
                  <MapPin
                    className="w-3.5 h-3.5 text-[#525660] shrink-0"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  Cidade de Maputo
                </span>
              </div>

              <h2
                style={{ transitionDelay: '40ms' }}
                className="ed-title-in mt-3 font-editorial-display font-medium text-[1.92rem] sm:text-[2.55rem] lg:text-[2.9rem] leading-[1.07] tracking-[-0.032em] antialiased"
              >
                <span className="block text-[#0D0E10]">
                  Mais segurança e menos risco
                </span>
                <span className="block font-normal text-[#525660]">
                  na hora de comprar.
                </span>
              </h2>

              <p
                style={{ transitionDelay: '110ms' }}
                className="ed-text-in mt-3.5 lg:mt-4 font-editorial-body text-[14.5px] sm:text-[15px] font-normal leading-[1.55] text-[#525660] max-w-[44ch] antialiased"
              >
                {renderAnchorBody(PRESENCE_SECTION.summary, PRESENCE_SUMMARY_ANCHOR, 'light')}
              </p>
            </div>

            {/* Asymmetric Bento Grid (1 + 2) */}
            <div
              data-testid="presenca-bento-grid"
              className="lg:col-span-7 grid grid-cols-2 gap-3 items-stretch"
            >
              {/* Card 01 · Loja Física (Full-width Dark Anchor with subtle radial pointer/scroll sheen) */}
              {featuredPillar && (
                <article
                  ref={darkCardRef}
                  data-testid="bento-card-01"
                  onPointerDown={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
                    const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100;
                    e.currentTarget.style.setProperty('--sheen-x', `${x.toFixed(1)}%`);
                    e.currentTarget.style.setProperty('--sheen-y', `${y.toFixed(1)}%`);
                  }}
                  style={{ transitionDelay: '160ms' }}
                  className="ed-card-in relative overflow-hidden col-span-2 rounded-[24px] bg-[#0D0E10] text-[#F8F8F6] border border-white/5 active:border-white/25 p-5 sm:p-6 lg:p-7 flex flex-col justify-between gap-5"
                >
                  <div
                    aria-hidden="true"
                    className="bento-dark-sheen pointer-events-none absolute inset-0"
                  />
                  <div className="relative z-10 flex items-center justify-between gap-3">
                    <span className="font-editorial-body text-[11.5px] font-normal tabular-nums tracking-[0.06em] text-[#8E93A0] antialiased">
                      01
                    </span>
                    <Store
                      aria-hidden="true"
                      className="w-[18px] h-[18px] text-[#8E93A0] shrink-0"
                      strokeWidth={1.5}
                    />
                  </div>

                  <div className="relative z-10">
                    <h3 className="font-editorial-display font-medium text-[1.22rem] sm:text-[1.4rem] lg:text-[1.5rem] leading-[1.16] tracking-[-0.024em] text-[#F8F8F6] antialiased">
                      {featuredPillar.title}
                    </h3>
                    <p
                      style={{ textWrap: 'pretty' }}
                      className="mt-2 font-editorial-body text-[14.5px] sm:text-[15px] font-normal leading-[1.52] text-[#A1A6B3] max-w-[46ch] antialiased"
                    >
                      {renderAnchorBody(
                        PILLAR_COMPACT_COPY[featuredPillar.id] ?? featuredPillar.description,
                        PILLAR_BODY_ANCHORS[featuredPillar.id]?.text ?? '',
                        'dark',
                        PILLAR_BODY_ANCHORS[featuredPillar.id]?.nowrap
                      )}
                    </p>
                  </div>
                </article>
              )}

              {/* Cards 02 & 03 · Side-by-side Equal-Height Tiles */}
              {secondaryPillars.map((pillar, idx) => {
                const IconComponent = SECONDARY_PILLAR_ICONS[idx] ?? MessageCircle;
                const isStone = idx === 1;
                const anchorConfig = PILLAR_BODY_ANCHORS[pillar.id];
                return (
                  <article
                    key={pillar.id}
                    data-testid={`bento-card-0${idx + 2}`}
                    style={{ transitionDelay: `${230 + idx * 70}ms` }}
                    className={`ed-card-in col-span-1 h-full rounded-[20px] px-4 py-5 sm:p-5 flex flex-col justify-start text-[#0D0E10] ${
                      isStone
                        ? 'bg-[#EAEAE6] border border-[#0D0E10]/8 active:border-[#0D0E10]/28'
                        : 'bg-white border border-[#0D0E10]/12 active:border-[#0D0E10]/32 shadow-[0_1px_2px_rgba(13,14,16,0.03)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-editorial-body text-[11.5px] font-normal tabular-nums tracking-[0.06em] text-[#525660] antialiased">
                        0{idx + 2}
                      </span>
                      <IconComponent
                        aria-hidden="true"
                        className="w-4 h-4 text-[#525660] shrink-0"
                        strokeWidth={1.5}
                      />
                    </div>

                    <div className="mt-4 flex flex-col">
                      <h3 className="min-h-[2.6em] font-editorial-display font-medium text-[15px] sm:text-[1.06rem] leading-[1.24] tracking-[-0.02em] text-[#0D0E10] antialiased">
                        {pillar.title}
                      </h3>
                      <p
                        style={{ textWrap: 'pretty' }}
                        className="mt-1.5 font-editorial-body text-[13.5px] sm:text-[14px] font-normal leading-[1.48] text-[#525660] antialiased"
                      >
                        {renderAnchorBody(
                          PILLAR_COMPACT_COPY[pillar.id] ?? pillar.description,
                          anchorConfig?.text ?? '',
                          'light',
                          anchorConfig?.nowrap
                        )}
                      </p>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* =====================================================================
          2. COMO FUNCIONA (#processo) — Open Vertical Timeline with Scroll Fill
      ===================================================================== */}
      <section
        id="processo"
        data-testid="section-processo"
        data-revealed="false"
        className="ed-section relative w-full py-12 md:py-16 border-t border-[#0D0E10]/8 scroll-mt-16 overflow-x-clip [contain:layout_style_paint]"
      >
        <div className="max-w-[1440px] w-full mx-auto px-5 sm:px-8 md:px-12 lg:pr-24 box-border">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-12 items-start">
            {/* Section Title */}
            <div className="lg:col-span-5">
              <p className="ed-title-in font-editorial-body text-[11.5px] font-normal uppercase tracking-[0.14em] text-[#525660] antialiased">
                Como funciona
              </p>
              <h2
                style={{ transitionDelay: '50ms' }}
                className="ed-title-in mt-2 font-editorial-display font-medium text-[1.82rem] sm:text-[2.45rem] lg:text-[2.8rem] leading-[1.07] tracking-[-0.032em] antialiased"
              >
                <span className="block text-[#0D0E10]">
                  Compra clara e risco reduzido
                </span>
                <span className="block font-normal text-[#525660]">
                  do início ao fim.
                </span>
              </h2>
            </div>

            {/* Open Vertical Timeline */}
            <ol
              ref={timelineRef}
              data-testid="processo-timeline"
              className="relative lg:col-span-7 flex flex-col"
            >
              {/* Continuous Base Track + Scroll-Linked Dark Progress Fill */}
              {timelineMetrics.height > 0 && (
                <div
                  aria-hidden="true"
                  style={{
                    top: `${timelineMetrics.top}px`,
                    height: `${timelineMetrics.height}px`,
                  }}
                  className="pointer-events-none absolute left-[8.25px] w-[1.5px] bg-[#0D0E10]/14 overflow-hidden"
                >
                  <div
                    ref={timelineFillRef}
                    data-testid="timeline-progress-fill"
                    style={{
                      transformOrigin: 'top center',
                      transform: 'scaleY(0)',
                    }}
                    className="w-full h-full bg-[#0D0E10] will-change-transform motion-reduce:hidden"
                  />
                </div>
              )}

              {CLOSING_STEPS.map((step, idx) => {
                const isLast = idx === CLOSING_STEPS.length - 1;
                const isFirst = idx === 0;
                return (
                  <li
                    key={step.index}
                    ref={(el) => {
                      stepRowRefs.current[idx] = el;
                    }}
                    data-timeline-step={idx}
                    data-step-reached={isFirst ? 'true' : 'false'}
                    style={{ transitionDelay: `${110 + idx * 75}ms` }}
                    className={`ed-text-in grid grid-cols-[1.75rem_1fr] gap-x-3 transition-[opacity,transform] duration-200 active:scale-[0.988] motion-reduce:!opacity-100 motion-reduce:active:scale-100 ${
                      isFirst ? 'opacity-100' : 'opacity-65 data-[step-reached=true]:opacity-100'
                    } ${isLast ? 'pb-0' : 'pb-7'}`}
                  >
                    {/* Left Track Column: 10px Node with Clean #F8F8F6 Ring Break & subtle reached scale */}
                    <div className="relative flex justify-start">
                      <span
                        ref={(el) => {
                          dotRefs.current[idx] = el;
                        }}
                        data-reached={isFirst ? 'true' : 'false'}
                        aria-hidden="true"
                        className={`relative z-10 ml-[4px] mt-[3px] h-2.5 w-2.5 rounded-full shrink-0 ring-4 ring-[#F8F8F6] transition-[transform,background-color,border-color] duration-300 motion-reduce:transition-none ${
                          isFirst
                            ? 'bg-[#0D0E10] border border-[#0D0E10] scale-125'
                            : 'bg-[#F8F8F6] border-[1.5px] border-[#0D0E10]/35 scale-100'
                        }`}
                      />
                    </div>

                    {/* Right Content Column */}
                    <div>
                      <span
                        ref={(el) => {
                          stepLabelRefs.current[idx] = el;
                        }}
                        className={`block font-editorial-body text-[11.5px] tabular-nums tracking-[0.06em] leading-none transition-colors duration-200 antialiased ${
                          isFirst
                            ? 'font-medium text-[#0D0E10]'
                            : 'font-normal text-[#525660]'
                        }`}
                      >
                        {step.index}
                      </span>
                      <h3 className="mt-1.5 font-editorial-display font-medium text-[1.12rem] sm:text-[1.24rem] leading-[1.2] tracking-[-0.02em] text-[#0D0E10] antialiased">
                        {step.title}
                      </h3>
                      <p
                        style={{ textWrap: 'pretty' }}
                        className="mt-1.5 font-editorial-body text-[14.5px] sm:text-[15px] font-normal leading-[1.55] text-[#525660] max-w-[52ch] antialiased"
                      >
                        {renderAnchorBody(step.description, STEP_BODY_ANCHORS[idx] ?? '', 'light')}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      </section>

      {/* =====================================================================
          3. CATEGORIAS — Compact Horizontal Chip Rail with Soft Right Fade
      ===================================================================== */}
      <section
        id="categorias"
        data-testid="section-categorias"
        data-revealed="false"
        aria-labelledby="categorias-heading"
        className="ed-section relative w-full py-8 md:py-10 border-t border-[#0D0E10]/8 overflow-x-clip [contain:layout_style_paint]"
      >
        <div className="max-w-[1440px] w-full mx-auto px-5 sm:px-8 md:px-12 lg:pr-24 box-border">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 lg:gap-12 items-center">
            <div className="lg:col-span-5">
              <p
                id="categorias-heading"
                className="ed-text-in font-editorial-body text-[11.5px] font-normal uppercase tracking-[0.14em] text-[#525660] antialiased"
              >
                Categorias
              </p>
            </div>

            <div className="ed-text-in lg:col-span-7 -mx-5 sm:-mx-8 md:-mx-12 lg:mx-0">
              <nav
                aria-label="Navegar por categorias"
                data-testid="categorias-rail"
                className="ed-rail-nudge no-scrollbar flex gap-2.5 overflow-x-auto snap-x snap-proximity scroll-pl-5 sm:scroll-pl-8 md:scroll-pl-12 lg:scroll-pl-0 px-5 sm:px-8 md:px-12 lg:px-0 py-0.5 [mask-image:linear-gradient(to_right,black_88%,transparent_100%)] lg:[mask-image:none]"
              >
                {MEDIA_CHAPTERS.map((chapter, idx) => {
                  const isActiveCategory = activeIndex === idx;
                  return (
                    <button
                      key={chapter.id}
                      type="button"
                      data-category-chip={chapter.id}
                      data-active={isActiveCategory ? 'true' : 'false'}
                      onClick={() => handleSelectCategory(chapter.id, idx)}
                      className={`group whitespace-nowrap shrink-0 snap-start min-h-[44px] px-4 py-2.5 rounded-full border inline-flex items-center gap-2 cursor-pointer focus-ink transition-[colors,transform,border-color,background-color] duration-150 active:bg-[#0D0E10] active:text-[#F8F8F6] active:border-[#0D0E10] active:scale-[0.95] ${
                        isActiveCategory
                          ? 'border-[#0D0E10]/45 bg-[#0D0E10]/[0.04] text-[#0D0E10]'
                          : 'border-[#0D0E10]/12 bg-white text-[#0D0E10] hover:border-[#0D0E10]/30'
                      }`}
                    >
                      <span
                        className={`text-[11px] font-normal tabular-nums group-active:text-[#A1A6B3] transition-colors antialiased ${
                          isActiveCategory ? 'text-[#D91B7A] font-medium' : 'text-[#525660]'
                        }`}
                      >
                        {chapter.index}
                      </span>
                      <span className="font-editorial-display text-[14px] font-medium leading-none antialiased">
                        {chapter.title}
                      </span>
                      <span
                        aria-hidden="true"
                        className="text-[11px] leading-none text-[#525660] group-active:text-[#F8F8F6] transition-colors"
                      >
                        ↗
                      </span>
                    </button>
                  );
                })}
              </nav>
            </div>
          </div>
        </div>
      </section>

      {/* =====================================================================
          4. DÚVIDAS FREQUENTES (#duvidas) — Minimal Hairline Accordion
      ===================================================================== */}
      <section
        id="duvidas"
        data-testid="section-duvidas"
        data-revealed="false"
        className="ed-section relative w-full pt-12 pb-16 md:pt-16 md:pb-20 border-t border-[#0D0E10]/8 scroll-mt-16 overflow-x-clip [contain:layout_style_paint]"
      >
        <div className="max-w-[1440px] w-full mx-auto px-5 sm:px-8 md:px-12 lg:pr-24 box-border">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-12 items-start">
            {/* Section Title */}
            <div className="lg:col-span-5">
              <p className="ed-title-in font-editorial-body text-[11.5px] font-normal uppercase tracking-[0.14em] text-[#525660] antialiased">
                Dúvidas frequentes
              </p>
              <h2
                style={{ transitionDelay: '50ms' }}
                className="ed-title-in mt-2 font-editorial-display font-medium text-[1.85rem] sm:text-[2.45rem] lg:text-[2.8rem] leading-[1.07] tracking-[-0.032em] antialiased"
              >
                <span className="block text-[#0D0E10]">
                  Segurança e respostas
                </span>
                <span className="block font-normal text-[#525660]">
                  antes de comprar.
                </span>
              </h2>
            </div>

            {/* Hairline Accordion with Active Surface Distinction */}
            <div
              data-testid="faq-accordion"
              style={{ transitionDelay: '110ms' }}
              className={`ed-text-in lg:col-span-7 ${
                openFaqIdx === 0 ? '' : 'border-t border-[#0D0E10]/10'
              }`}
            >
              {FAQ_ITEMS.map((item, idx) => {
                const isOpen = openFaqIdx === idx;
                const isBeforeOpen = openFaqIdx !== null && idx === openFaqIdx - 1;
                const indexLabel = String(idx + 1).padStart(2, '0');
                const triggerId = `faq-trigger-${item.id}`;
                const panelId = `faq-panel-${item.id}`;
                const answerText = FAQ_ANSWER_OVERRIDES[item.id] ?? item.answer;
                return (
                  <div
                    key={item.id}
                    data-faq-item={idx}
                    data-open={isOpen ? 'true' : 'false'}
                    className={`transition-[background-color,border-color,box-shadow] duration-200 ${
                      isOpen
                        ? `${idx === 0 ? 'mb-1.5' : 'my-1.5'} rounded-2xl bg-white px-[15px] -mx-4 border border-[#0D0E10]/12 shadow-[0_6px_20px_rgba(13,14,16,0.05)]`
                        : `${isBeforeOpen ? '' : 'border-b border-[#0D0E10]/10'} bg-transparent`
                    }`}
                  >
                    <button
                      id={triggerId}
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={panelId}
                      onClick={() => setOpenFaqIdx((prev) => (prev === idx ? null : idx))}
                      className="min-h-[56px] w-full flex items-start justify-between gap-4 text-left py-4 cursor-pointer focus-ink transition-transform duration-150 active:scale-[0.99]"
                    >
                      <span className="flex items-start gap-3 min-w-0">
                        <span
                          className={`w-5 pt-[2px] font-editorial-body text-[11.5px] tabular-nums shrink-0 transition-colors duration-200 antialiased ${
                            isOpen
                              ? 'font-medium text-[#0D0E10]'
                              : 'font-normal text-[#525660]'
                          }`}
                        >
                          {indexLabel}
                        </span>
                        <span className="font-editorial-display text-[15px] sm:text-[16px] font-medium text-[#0D0E10] leading-[1.35] tracking-[-0.012em] antialiased">
                          {item.question}
                        </span>
                      </span>

                      <Plus
                        aria-hidden="true"
                        strokeWidth={1.5}
                        className={`mt-[2px] w-[18px] h-[18px] shrink-0 transition-all duration-200 motion-reduce:transition-none ${
                          isOpen
                            ? 'rotate-45 text-[#0D0E10]'
                            : 'rotate-0 text-[#525660]'
                        }`}
                      />
                    </button>

                    <div
                      id={panelId}
                      role="region"
                      aria-labelledby={triggerId}
                      className={`grid transition-[grid-template-rows,opacity] duration-[260ms] ease-out motion-reduce:transition-none ${
                        isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                      }`}
                    >
                      <div className="overflow-hidden">
                        <p
                          style={{ textWrap: 'pretty' }}
                          className="pb-5 pl-8 pr-6 font-editorial-body text-[14.5px] sm:text-[15px] font-normal leading-[1.55] text-[#525660] max-w-[58ch] antialiased"
                        >
                          {renderAnchorBody(answerText, FAQ_BODY_ANCHORS[item.id] ?? '', 'light')}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
});
