import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, Copy, X } from 'lucide-react';
import { BRAND_INFO } from '../data/chapters';

interface VipAccessModalProps {
  isOpen: boolean;
  vipUrl: string;
  onClose: () => void;
}

export function VipAccessModal({ isOpen, vipUrl, onClose }: VipAccessModalProps) {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setCopied(false);
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    closeBtnRef.current?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(vipUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="vip-modal-title"
      data-testid="vip-modal"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6"
    >
      <div
        aria-hidden="true"
        onClick={onClose}
        className="modal-backdrop-in fixed inset-0 bg-canvas-dark/85 backdrop-blur-md touch-no-blur"
      />

      <div
        className="modal-panel-in relative z-10 w-full max-w-[440px] rounded-t-3xl sm:rounded-3xl bg-studio-floor border border-white/12 px-6 pt-6 pb-[max(1.75rem,env(safe-area-inset-bottom))] sm:p-8 box-border shadow-2xl"
      >
        <div className="flex items-center justify-between gap-4">
          <span className="font-sans text-[13px] font-medium text-stone">
            Acesso direto
          </span>

          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Fechar janela de acesso VIP"
            data-testid="vip-modal-close"
            className="min-h-[44px] min-w-[44px] -mr-2 rounded-full inline-flex items-center justify-center text-stone hover-ivory touch-press focus-ivory cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <h2
          id="vip-modal-title"
          style={{ textWrap: 'balance' }}
          className="mt-3 font-display font-bold text-[1.85rem] sm:text-[2.15rem] leading-[1.08] tracking-[-0.03em] text-ivory"
        >
          {BRAND_INFO.wordmark}{' '}
          <span className="type-serif-emphasis font-medium text-[1.05em]">Grupo VIP.</span>
        </h2>

        <p className="mt-3 font-sans text-[14.5px] leading-[1.6] text-neutral-300">
          Fotos e preços publicados no WhatsApp pelo administrador à medida que entram — saída livre a qualquer hora.
        </p>

        <div className="mt-7 flex flex-col gap-3">
          <a
            href={vipUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="vip-modal-join-link"
            onClick={() => window.setTimeout(onClose, 180)}
            className="btn-primary-solid btn-cta-editorial min-h-[52px] w-full px-6 rounded-full bg-neo-magenta hover-magenta text-white font-display text-[15px] font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap focus-ivory"
          >
            <span>Abrir grupo no WhatsApp</span>
            <ArrowUpRight className="cta-arrow w-[18px] h-[18px] shrink-0" strokeWidth={2} aria-hidden="true" />
          </a>

          <button
            type="button"
            onClick={handleCopyLink}
            data-testid="vip-modal-copy"
            className="min-h-[44px] mx-auto inline-flex items-center gap-2 font-sans text-[13px] font-medium text-neutral-300 hover-ivory touch-press focus-ivory cursor-pointer whitespace-nowrap"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 text-ivory" aria-hidden="true" />
                <span className="text-ivory">Link copiado</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" aria-hidden="true" />
                <span>Copiar link do grupo</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
