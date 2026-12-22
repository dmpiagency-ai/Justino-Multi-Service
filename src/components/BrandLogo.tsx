import React from 'react';

type BrandLogoProps = {
  variant?: 'icon' | 'compact' | 'full';
  tone?: 'dark' | 'light'; // dark = fundo escuro (logo branco), light = fundo claro (logo preto)
  className?: string;
  animated?: boolean;
};

export function JustinoMark({
  className = 'w-8 h-8',
  animated = false,
}: {
  className?: string;
  animated?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 100 100"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M12 58 H32 V60 A14 14 0 0 0 60 60 V42 H68 L70 40 V54 L80 44 V60 A34 34 0 0 1 12 60 Z"
        fill="currentColor"
        className={animated ? 'logo-part-base' : undefined}
      />
      <path
        d="M26 24 H54 L39 39 H26 Z"
        fill="currentColor"
        className={animated ? 'logo-part-bar' : undefined}
      />
      <path
        d="M87 7 H63 L50 20 H64 L46 38 H66 L74 30 V44 L87 31 Z"
        fill="#D91B7A"
        className={animated ? 'logo-part-spark' : undefined}
      />
    </svg>
  );
}

export function BrandLogo({
  variant = 'compact',
  tone = 'dark',
  className = '',
  animated = false,
}: BrandLogoProps) {
  const mainColor = tone === 'dark' ? 'text-[#F8F8F6]' : 'text-[#0D0E10]';
  const subColor = tone === 'dark' ? 'text-[#A1A6B3]' : 'text-[#5A5F6B]';

  if (variant === 'icon') {
    return (
      <span className={`inline-flex ${mainColor} ${className}`}>
        <JustinoMark className="w-8 h-8" animated={animated} />
      </span>
    );
  }

  if (variant === 'full') {
    return (
      <div className={`inline-flex flex-col items-center gap-3 ${mainColor} ${className}`}>
        <JustinoMark className="w-16 h-16" animated={animated} />
        <div className="flex flex-col items-center leading-none">
          <span
            className={`font-[family-name:var(--font-heading)] text-3xl font-bold tracking-[0.04em] uppercase ${
              animated ? 'logo-word-rise' : ''
            }`}
          >
            JUSTINO
          </span>
          <span
            className={`font-[family-name:var(--font-body)] text-[11px] font-medium tracking-[0.28em] uppercase mt-2 ${subColor} ${
              animated ? 'logo-sub-rise' : ''
            }`}
          >
            MULTI-SERVICE
          </span>
        </div>
      </div>
    );
  }

  // compact (Header mobile & desktop)
  return (
    <div className={`inline-flex items-center gap-2 ${mainColor} ${className}`}>
      <JustinoMark className="w-6 h-6 shrink-0" animated={animated} />
      <span className="font-[family-name:var(--font-heading)] text-[17px] font-bold tracking-[0.05em] uppercase leading-none">
        JUSTINO
      </span>
    </div>
  );
}
