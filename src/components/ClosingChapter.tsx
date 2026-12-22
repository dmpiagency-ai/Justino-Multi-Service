import { useCallback, useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { ArrowUpRight, Check, Copy } from 'lucide-react';
import {
  BRAND_INFO,
  CLOSING_CHAPTER,
  REQUEST_CATEGORIES,
  TOTAL_CHAPTERS,
} from '../data/chapters';
import {
  buildCustomRequestWhatsAppUrl,
  validateCustomRequest,
} from '../utils/scrolly';

gsap.registerPlugin(ScrollTrigger);

interface ClosingChapterProps {
  enableReveals?: boolean;
  onOpenVipModal: () => void;
  onBecomeActive: (chapterIndex: number) => void;
}

type ClosingTab = 'vip' | 'pedido';

export function ClosingChapter({
  enableReveals = true,
  onOpenVipModal,
  onBecomeActive,
}: ClosingChapterProps) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const footerWordmarkRef = useRef<HTMLDivElement | null>(null);
  const wordmarkLine1Ref = useRef<HTMLSpanElement | null>(null);
  const wordmarkLine2Ref = useRef<HTMLSpanElement | null>(null);
  const detailsInputRef = useRef<HTMLInputElement | null>(null);
  const onBecomeActiveRef = useRef(onBecomeActive);
  onBecomeActiveRef.current = onBecomeActive;

  const [activeTab, setActiveTab] = useState<ClosingTab>('vip');
  const [category, setCategory] = useState<string>(REQUEST_CATEGORIES[0]);
  const [details, setDetails] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [copiedChannel, setCopiedChannel] = useState<'whatsapp' | 'phone' | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const handleCopyNumber = useCallback(async (channel: 'whatsapp' | 'phone', value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedChannel(channel);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedChannel((prev) => (prev === channel ? null : prev));
      }, 1800);
    } catch {
      // Clipboard API unavailable in restricted context; direct links remain active.
    }
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;

    const isCoarseOrMobile =
      typeof window !== 'undefined' &&
      (window.innerWidth < 1024 ||
        window.matchMedia?.('(pointer: coarse)').matches ||
        window.matchMedia?.('(hover: none)').matches);

    // Lightweight IntersectionObserver tracks Chapter 06 active state with zero ScrollTrigger overhead
    let activeIo: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      activeIo = new IntersectionObserver(
        ([entry]) => {
          if (entry?.isIntersecting) {
            onBecomeActiveRef.current(5);
          } else if (entry && entry.boundingClientRect.top > window.innerHeight * 0.45) {
            onBecomeActiveRef.current(4);
          }
        },
        { rootMargin: '-45% 0px -10% 0px', threshold: 0 }
      );
      activeIo.observe(section);
    }

    // Desktop fine-pointer keeps scrubbed parallax; mobile/touch skips GSAP scrub loops for silky 1:1 native scroll
    const ctx =
      enableReveals && !isCoarseOrMobile
        ? gsap.context(() => {
            if (stageRef.current) {
              gsap.fromTo(
                stageRef.current,
                { opacity: 0.4, y: 28 },
                {
                  opacity: 1,
                  y: 0,
                  ease: 'none',
                  force3D: true,
                  scrollTrigger: {
                    trigger: section,
                    start: 'top 94%',
                    end: 'top 42%',
                    scrub: 0.4,
                  },
                }
              );
            }

            if (footerWordmarkRef.current && wordmarkLine1Ref.current) {
              gsap.fromTo(
                wordmarkLine1Ref.current,
                { xPercent: -3.2, yPercent: 18, opacity: 0.42 },
                {
                  xPercent: 0,
                  yPercent: 0,
                  opacity: 1,
                  ease: 'none',
                  force3D: true,
                  scrollTrigger: {
                    trigger: footerWordmarkRef.current,
                    start: 'top 98%',
                    end: 'bottom bottom',
                    scrub: 0.45,
                  },
                }
              );
            }

            if (footerWordmarkRef.current && wordmarkLine2Ref.current) {
              gsap.fromTo(
                wordmarkLine2Ref.current,
                { xPercent: 3.4, yPercent: 26, opacity: 0.34 },
                {
                  xPercent: 0,
                  yPercent: 0,
                  opacity: 1,
                  ease: 'none',
                  force3D: true,
                  scrollTrigger: {
                    trigger: footerWordmarkRef.current,
                    start: 'top 98%',
                    end: 'bottom bottom',
                    scrub: 0.45,
                  },
                }
              );
            }
          }, section)
        : null;

    let wordmarkIo: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined' && footerWordmarkRef.current) {
      const wm = footerWordmarkRef.current;
      wordmarkIo = new IntersectionObserver(
        ([entry]) => {
          wm.dataset.inView = entry?.isIntersecting ? 'true' : 'false';
        },
        { rootMargin: '120px 0px' }
      );
      wordmarkIo.observe(wm);
    }

    return () => {
      activeIo?.disconnect();
      ctx?.revert();
      wordmarkIo?.disconnect();
    };
  }, [enableReveals]);

  const validation = validateCustomRequest({ category, details, location: '' });
  const liveWhatsAppUrl = validation.valid
    ? buildCustomRequestWhatsAppUrl({ category, details, location: '' })
    : null;

  const handleInvalidAttempt = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validation.valid) {
      setError(validation.error ?? 'Descreva brevemente o que procura.');
      detailsInputRef.current?.focus();
    }
  };

  const totalFormatted = String(TOTAL_CHAPTERS).padStart(2, '0');

  return (
    <section
      ref={sectionRef}
      id={CLOSING_CHAPTER.id}
      data-testid="chapter-contacto"
      data-chapter-index={CLOSING_CHAPTER.index}
      className="relative w-full min-h-0 lg:min-h-[100svh] bg-canvas-dark text-ivory flex flex-col justify-between pt-24 pb-0 md:pt-28 md:pb-0 overflow-x-clip"
    >
      <div
        ref={stageRef}
        className="relative z-10 max-w-[1440px] w-full mx-auto px-5 sm:px-8 md:px-12 my-auto py-4 md:py-8 box-border will-change-transform"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-16 items-start">
          {/* Left Conversion Statement */}
          <div className="lg:col-span-6">
            <p className="font-display text-[12px] font-normal tracking-[0.06em] tabular-nums text-[#8E93A0] antialiased">
              <span className="text-[#F8F8F6]">{CLOSING_CHAPTER.index}</span>
              <span className="font-editorial-serif italic text-[#8E93A0] mx-1.5">/</span>
              <span>{totalFormatted}</span>
            </p>

            <h2
              style={{ textWrap: 'balance' }}
              className="mt-3 font-display font-medium text-[2.25rem] sm:text-[3.15rem] lg:text-[3.9rem] leading-[1.04] tracking-[-0.034em] text-[#F8F8F6] antialiased"
            >
              Quem entra primeiro escolhe{' '}
              <span className="type-serif-emphasis font-medium text-[1.05em] text-[#F8F8F6]">
                melhor.
              </span>
            </h2>

            <p className="mt-4 font-sans text-[15px] sm:text-[16px] leading-[1.48] tracking-[0.005em] font-normal text-[#A1A6B3] max-w-[38ch] [text-wrap:pretty] antialiased">
              Entrar é gratuito e sem compromisso.{' '}
              <span className="font-medium text-[#F8F8F6]">Acompanhe os melhores preços</span> ou
              peça já o que procura.
            </p>
          </div>

          {/* Right Editorial Contact Console (Grupo VIP / Fazer Pedido) */}
          <div className="lg:col-span-6 w-full lg:pl-6">
            {/* Architectural Bottom-Ruled Tab Switcher */}
            <div
              role="tablist"
              aria-label="Canal de contacto"
              className="relative grid grid-cols-2 border-b border-white/14 mb-6"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'vip'}
                onClick={() => setActiveTab('vip')}
                className={`relative min-h-[48px] pb-3.5 text-left font-display text-[15px] sm:text-[16px] tracking-[-0.015em] whitespace-nowrap cursor-pointer touch-press focus-ivory transition-colors duration-200 flex items-center justify-between pr-4 antialiased ${
                  activeTab === 'vip'
                    ? 'text-[#F8F8F6] font-medium'
                    : 'text-[#8E93A0] font-normal hover-ivory'
                }`}
              >
                <span>Grupo VIP</span>
                <span
                  aria-hidden="true"
                  className={`font-display text-[11px] font-normal tabular-nums transition-colors duration-200 ${
                    activeTab === 'vip' ? 'text-neo-magenta' : 'text-[#8E93A0]'
                  }`}
                >
                  01
                </span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'pedido'}
                onClick={() => setActiveTab('pedido')}
                data-testid="tab-fazer-pedido"
                className={`relative min-h-[48px] pb-3.5 pl-4 text-left font-display text-[15px] sm:text-[16px] tracking-[-0.015em] whitespace-nowrap cursor-pointer touch-press focus-ivory transition-colors duration-200 flex items-center justify-between border-l border-white/10 antialiased ${
                  activeTab === 'pedido'
                    ? 'text-[#F8F8F6] font-medium'
                    : 'text-[#8E93A0] font-normal hover-ivory'
                }`}
              >
                <span>Fazer Pedido</span>
                <span
                  aria-hidden="true"
                  className={`font-display text-[11px] font-normal tabular-nums transition-colors duration-200 ${
                    activeTab === 'pedido' ? 'text-neo-magenta' : 'text-[#8E93A0]'
                  }`}
                >
                  02
                </span>
              </button>

              {/* Sliding hairline indicator (compositor-only transform) */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute left-0 -bottom-px h-[2px] w-1/2 bg-ivory transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] will-change-transform"
                style={{
                  transform:
                    activeTab === 'vip'
                      ? 'translate3d(0%, 0, 0)'
                      : 'translate3d(100%, 0, 0)',
                }}
              />
            </div>

            {activeTab === 'vip' ? (
              <div key="panel-vip" className="tab-panel-reveal">
                {/* Open Hairline-Ruled Contact Ledger */}
                <div className="flex flex-col">
                  {/* WhatsApp Row */}
                  <div
                    style={{ animationDelay: '0ms' }}
                    className="tab-row-stagger ledger-row border-b border-white/12 flex items-center justify-between gap-3 py-4 sm:py-5"
                  >
                    <a
                      href={BRAND_INFO.whatsappDirectUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 min-w-0 flex flex-col gap-1 group focus-ivory rounded-sm touch-press"
                    >
                      <span className="font-sans text-[12.5px] font-normal tracking-[0.02em] text-[#8E93A0] antialiased">
                        WhatsApp
                      </span>
                      <span className="ledger-number font-display font-medium tabular-nums text-[1.28rem] sm:text-[1.58rem] leading-[1.15] tracking-[-0.028em] text-[#F8F8F6] whitespace-nowrap transition-colors duration-200 antialiased">
                        {BRAND_INFO.whatsappDisplay}
                      </span>
                    </a>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopyNumber('whatsapp', BRAND_INFO.whatsappDisplay)}
                        aria-label={
                          copiedChannel === 'whatsapp'
                            ? 'Número do WhatsApp copiado'
                            : 'Copiar número do WhatsApp'
                        }
                        className={`min-w-[44px] min-h-[44px] rounded-full inline-flex items-center justify-center cursor-pointer touch-press focus-ivory transition-colors duration-200 ${
                          copiedChannel === 'whatsapp'
                            ? 'text-[#F8F8F6] bg-white/10'
                            : 'text-[#8E93A0] hover-ivory'
                        }`}
                      >
                        {copiedChannel === 'whatsapp' ? (
                          <Check className="w-[17px] h-[17px]" strokeWidth={2} />
                        ) : (
                          <Copy className="w-[16px] h-[16px]" strokeWidth={1.75} />
                        )}
                      </button>

                      <a
                        href={BRAND_INFO.whatsappDirectUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Abrir conversa no WhatsApp"
                        className="min-w-[44px] min-h-[44px] rounded-full inline-flex items-center justify-center text-[#8E93A0] hover-ivory touch-press focus-ivory"
                      >
                        <ArrowUpRight className="ledger-arrow w-[20px] h-[20px]" strokeWidth={1.75} />
                      </a>
                    </div>
                  </div>

                  {/* Chamadas Row */}
                  <div
                    style={{ animationDelay: '45ms' }}
                    className="tab-row-stagger ledger-row border-b border-white/12 flex items-center justify-between gap-3 py-4 sm:py-5"
                  >
                    <a
                      href={`tel:${BRAND_INFO.phoneDigits}`}
                      className="flex-1 min-w-0 flex flex-col gap-1 focus-ivory rounded-sm touch-press"
                    >
                      <span className="font-sans text-[12.5px] font-normal tracking-[0.02em] text-[#8E93A0] antialiased">
                        Chamadas
                      </span>
                      <span className="ledger-number font-display font-medium tabular-nums text-[1.28rem] sm:text-[1.58rem] leading-[1.15] tracking-[-0.028em] text-[#F8F8F6] whitespace-nowrap transition-colors duration-200 antialiased">
                        {BRAND_INFO.phoneDisplay}
                      </span>
                    </a>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopyNumber('phone', BRAND_INFO.phoneDisplay)}
                        aria-label={
                          copiedChannel === 'phone'
                            ? 'Número de chamadas copiado'
                            : 'Copiar número de chamadas'
                        }
                        className={`min-w-[44px] min-h-[44px] rounded-full inline-flex items-center justify-center cursor-pointer touch-press focus-ivory transition-colors duration-200 ${
                          copiedChannel === 'phone'
                            ? 'text-[#F8F8F6] bg-white/10'
                            : 'text-[#8E93A0] hover-ivory'
                        }`}
                      >
                        {copiedChannel === 'phone' ? (
                          <Check className="w-[17px] h-[17px]" strokeWidth={2} />
                        ) : (
                          <Copy className="w-[16px] h-[16px]" strokeWidth={1.75} />
                        )}
                      </button>

                      <a
                        href={`tel:${BRAND_INFO.phoneDigits}`}
                        aria-label="Ligar agora"
                        className="min-w-[44px] min-h-[44px] rounded-full inline-flex items-center justify-center text-[#8E93A0] hover-ivory touch-press focus-ivory"
                      >
                        <ArrowUpRight className="ledger-arrow w-[20px] h-[20px]" strokeWidth={1.75} />
                      </a>
                    </div>
                  </div>

                  {/* Atendimento Row */}
                  <div
                    style={{ animationDelay: '90ms' }}
                    className="tab-row-stagger border-b border-white/12 flex flex-col sm:flex-row sm:items-baseline justify-between gap-1.5 py-4 sm:py-5"
                  >
                    <span className="font-sans text-[12.5px] font-normal tracking-[0.02em] text-[#8E93A0] shrink-0 antialiased">
                      Atendimento
                    </span>
                    <span className="font-display font-medium text-[16px] sm:text-[17px] tracking-[-0.015em] text-[#F8F8F6] sm:text-right antialiased">
                      {BRAND_INFO.coverageDisplay}
                    </span>
                  </div>
                </div>

                {/* Primary Action */}
                <div style={{ animationDelay: '130ms' }} className="tab-row-stagger mt-7 sm:mt-8">
                  <button
                    type="button"
                    onClick={onOpenVipModal}
                    data-testid="closing-vip-cta"
                    className="btn-primary-solid btn-cta-editorial min-h-[56px] w-full px-6 rounded-full bg-neo-magenta hover-magenta text-white font-display text-[15.5px] font-semibold tracking-[-0.01em] inline-flex items-center justify-between gap-3 whitespace-nowrap cursor-pointer focus-ivory"
                  >
                    <span>{CLOSING_CHAPTER.ctaLabel}</span>
                    <ArrowUpRight className="cta-arrow w-[19px] h-[19px] shrink-0" strokeWidth={2} />
                  </button>

                  <p className="mt-3 font-sans text-[13px] font-normal text-[#8E93A0] antialiased">
                    Acesso gratuito · Pode sair quando quiser
                  </p>
                </div>
              </div>
            ) : (
              <form
                key="panel-pedido"
                onSubmit={handleInvalidAttempt}
                noValidate
                className="tab-panel-reveal flex flex-col gap-6"
              >
                <p className="font-sans text-[14.5px] leading-[1.55] font-normal text-[#A1A6B3] antialiased">
                  Já sabe o que quer? Indique o modelo e o orçamento para respondermos rápido com a melhor opção.
                </p>

                <div className="flex flex-col gap-3">
                  <span className="font-sans text-[12.5px] font-normal tracking-[0.02em] text-[#8E93A0] antialiased">
                    Categoria
                  </span>
                  <div
                    role="group"
                    aria-label="Selecionar categoria"
                    className="flex flex-wrap gap-x-2 gap-y-2"
                  >
                    {REQUEST_CATEGORIES.map((cat) => {
                      const isSelected = category === cat;
                      return (
                        <button
                          key={cat}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => setCategory(cat)}
                          className={`min-h-[42px] px-4 rounded-lg border font-sans text-[13.5px] font-medium whitespace-nowrap cursor-pointer touch-press focus-ivory transition-colors duration-200 antialiased ${
                            isSelected
                              ? 'border-ivory bg-ivory text-canvas-dark'
                              : 'border-white/14 bg-transparent text-[#A1A6B3] hover-border-ivory'
                          }`}
                        >
                          {cat}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="request-details"
                    className="font-sans text-[12.5px] font-normal tracking-[0.02em] text-[#8E93A0] antialiased"
                  >
                    O que procura?
                  </label>
                  <input
                    ref={detailsInputRef}
                    id="request-details"
                    type="text"
                    value={details}
                    onChange={(e) => {
                      setDetails(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Ex.: modelo, capacidade ou valor pretendido..."
                    className="min-h-[52px] px-0 py-3 bg-transparent border-0 border-b border-white/25 text-[#F8F8F6] placeholder:text-[#8E93A0] font-display font-normal text-[17px] sm:text-[18px] tracking-[-0.012em] rounded-none focus:outline-none focus:border-ivory transition-colors duration-200 antialiased"
                  />
                </div>

                {error && (
                  <p
                    role="alert"
                    data-testid="request-error"
                    className="font-sans text-[13.5px] text-ivory border-b border-neo-magenta pb-2"
                  >
                    {error}
                  </p>
                )}

                {liveWhatsAppUrl ? (
                  <a
                    href={liveWhatsAppUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="send-order-whatsapp"
                    className="btn-primary-solid btn-cta-editorial min-h-[56px] w-full px-6 rounded-full bg-neo-magenta hover-magenta text-white font-display text-[15.5px] font-semibold tracking-[-0.01em] inline-flex items-center justify-between gap-3 whitespace-nowrap focus-ivory mt-1"
                  >
                    <span>Enviar pedido no WhatsApp</span>
                    <ArrowUpRight className="cta-arrow w-[19px] h-[19px] shrink-0" strokeWidth={2} />
                  </a>
                ) : (
                  <button
                    type="submit"
                    data-testid="prepare-request-btn"
                    className="btn-primary-solid btn-cta-editorial min-h-[56px] w-full px-6 rounded-full bg-neo-magenta hover-magenta text-white font-display text-[15.5px] font-semibold tracking-[-0.01em] inline-flex items-center justify-between gap-3 whitespace-nowrap cursor-pointer focus-ivory mt-1"
                  >
                    <span>Enviar pedido no WhatsApp</span>
                    <ArrowUpRight className="cta-arrow w-[19px] h-[19px] shrink-0" strokeWidth={2} />
                  </button>
                )}
              </form>
            )}
          </div>
        </div>
      </div>

      {/* Quiet Editorial Footer + Monumental Animated Flagship Brand Wordmark */}
      <footer className="relative w-full mt-10 md:mt-14 border-t border-white/10 overflow-x-clip">
        <div className="max-w-[1440px] w-full mx-auto px-5 sm:px-8 md:px-12 pt-5 pb-2 flex items-center justify-center sm:justify-between gap-2 text-center sm:text-left box-border">
          <span className="font-sans text-[13px] font-normal text-[#8E93A0] antialiased">
            {CLOSING_CHAPTER.footerCaption}
          </span>
          <a
            href="#smartphones"
            className="hidden sm:inline-flex font-sans text-[13px] font-normal text-[#8E93A0] hover-ivory whitespace-nowrap antialiased"
          >
            Voltar ao topo
          </a>
        </div>

        {/* Monumental Edge-to-Edge Animated Background Brand Wordmark */}
        <div
          ref={footerWordmarkRef}
          aria-hidden="true"
          className="footer-wordmark-stage relative w-full overflow-hidden select-none pointer-events-none pt-4 sm:pt-7 pb-8 sm:pb-10"
        >
          <div className="w-full px-2 sm:px-5 md:px-8 flex flex-col items-center justify-end text-center box-border">
            <span
              ref={wordmarkLine1Ref}
              className="footer-wordmark-text block w-full font-display font-extrabold text-[clamp(4.2rem,20.2vw,17.2rem)] leading-[0.94] tracking-[-0.048em] whitespace-nowrap will-change-transform"
            >
              Justino
            </span>
            <span
              ref={wordmarkLine2Ref}
              className="footer-wordmark-text block w-full font-editorial-serif italic font-semibold text-[clamp(2.6rem,12.8vw,11.6rem)] leading-[0.96] tracking-[-0.025em] whitespace-nowrap mt-1 sm:mt-2 lg:mt-2.5 pr-2 will-change-transform"
            >
              Multi-Service
            </span>
          </div>

          <div
            aria-hidden="true"
            className="footer-wordmark-mask pointer-events-none absolute inset-0"
          />
        </div>
      </footer>
    </section>
  );
}
