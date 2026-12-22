export type MediaChapterId =
  | 'smartphones'
  | 'viaturas'
  | 'gaming'
  | 'casa-tech'
  | 'imoveis';

export type ChapterId = MediaChapterId | 'contacto';

export interface MediaChapterConfig {
  kind: 'media';
  id: MediaChapterId;
  index: string;
  number: number;
  title: string;
  /** Single crisp human narrative sentence (max 2 lines on mobile) */
  tagline: string;
  /** Distinct action-oriented CTA label routing to Grupo VIP or contextual WhatsApp */
  inquiryLabel: string;
  /** Whether hero CTA opens Grupo VIP invite or direct WhatsApp inquiry */
  ctaTarget: 'group' | 'whatsapp';
  /** Render icon-only arrow CTA on 01–04 to preserve visual focus, keeping text CTA on 05 Casas */
  ctaStyle: 'icon' | 'text';
  /** Optimized runtime frame budget per chapter (typically 45–60 frames instead of 150–180) */
  targetFrames?: number;
  scrollCue: string;
  manifestPath: string;
  framesPath: string;
  fallbackVideoPath: string;
  mobileVideoUrl?: string;
  posterPath: string;
  ambientHue: 'neutral' | 'cobalt' | 'ice' | 'amber' | 'warm';
  trackHeightVh: number;
}

export interface ClosingChapterConfig {
  kind: 'closing';
  id: 'contacto';
  index: '06';
  number: 6;
  title: string;
  description: string;
  ctaLabel: string;
  footerCaption: string;
}

export interface PresencePillar {
  id: string;
  title: string;
  description: string;
}

export interface ClosingStep {
  index: string;
  title: string;
  description: string;
}

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

export type ChapterConfig = MediaChapterConfig | ClosingChapterConfig;

export const TOTAL_CHAPTERS = 6;
export const DEFAULT_CHAPTER_TARGET_FRAMES = 60;

export const BRAND_INFO = {
  wordmark: 'JUSTINO',
  fullName: 'Justino Multi-Service',
  whatsappDigits: '258845215325',
  whatsappDisplay: '+258 845215325',
  whatsappDirectUrl: 'https://wa.me/258845215325',
  phoneDigits: '+258875215325',
  phoneDisplay: '+258 875215325',
  coverageDisplay: 'Cidade de Maputo · Loja Física',
  defaultVipFallbackUrl:
    'https://chat.whatsapp.com/HrYAINCoHCX75uYOIWuezm?s=cl&p=a&iam=2',
} as const;

export const TOP_NAV_LINKS = [
  { id: 'destaques', label: 'Destaques', targetId: 'smartphones' },
  { id: 'presenca', label: 'Sobre', targetId: 'presenca' },
  { id: 'processo', label: 'Como funciona', targetId: 'processo' },
  { id: 'duvidas', label: 'Dúvidas', targetId: 'duvidas' },
] as const;

export const MEDIA_CHAPTERS: MediaChapterConfig[] = [
  {
    kind: 'media',
    id: 'smartphones',
    index: '01',
    number: 1,
    title: 'Smartphones',
    tagline: 'Alta performance e fotos de qualidade na palma da sua mão por um preço imperdível.',
    inquiryLabel: 'Conhecer modelos',
    ctaTarget: 'group',
    ctaStyle: 'icon',
    targetFrames: 60,
    scrollCue: 'Role para explorar',
    manifestPath: '/frames/smartphones/manifest.json',
    framesPath: '/frames/smartphones',
    fallbackVideoPath: '/videos/smartphones.mp4',
    mobileVideoUrl:
      'https://res.cloudinary.com/dwlfwnbt0/video/upload/c_limit,w_720,q_auto:good,vc_h264,ac_none/v1797961251/celulares-mao_qj3kzh.mp4',
    posterPath: '/src/assets/images/universe_celulares_1797608771677.jpg',
    ambientHue: 'neutral',
    trackHeightVh: 175,
  },
  {
    kind: 'media',
    id: 'viaturas',
    index: '02',
    number: 2,
    title: 'Viaturas',
    tagline: 'Seguro, econômico, confortável, motor impecável e documentação em dia.',
    inquiryLabel: 'Explorar viaturas',
    ctaTarget: 'whatsapp',
    ctaStyle: 'icon',
    targetFrames: 60,
    scrollCue: 'A seguir · Gaming',
    manifestPath: '/frames/viaturas/manifest.json',
    framesPath: '/frames/viaturas',
    fallbackVideoPath: '/videos/viaturas.mp4',
    mobileVideoUrl:
      'https://res.cloudinary.com/dwlfwnbt0/video/upload/c_limit,w_720,q_auto:good,vc_h264,ac_none/v1797961253/carro_v2_w6xmdd.mp4',
    posterPath: '/src/assets/images/universe_carros_1797608771466.jpg',
    ambientHue: 'cobalt',
    trackHeightVh: 165,
  },
  {
    kind: 'media',
    id: 'gaming',
    index: '03',
    number: 3,
    title: 'Gaming',
    tagline: 'Fácil conexão e tecnologia de ponta para diversão sem limites em alta resolução.',
    inquiryLabel: 'Ver lançamentos',
    ctaTarget: 'group',
    ctaStyle: 'icon',
    targetFrames: 60,
    scrollCue: 'A seguir · TVs & Portáteis',
    manifestPath: '/frames/gaming/manifest.json',
    framesPath: '/frames/gaming',
    fallbackVideoPath: '/videos/gaming.mp4',
    mobileVideoUrl:
      'https://res.cloudinary.com/dwlfwnbt0/video/upload/c_limit,w_720,q_auto:good,vc_h264,ac_none/v1797961247/PlayStation_5_hartconsloe_a_mkdjql.mp4',
    posterPath: '/src/assets/images/chapter_gaming_studio_1797774518610.jpg',
    ambientHue: 'ice',
    trackHeightVh: 165,
  },
  {
    kind: 'media',
    id: 'casa-tech',
    index: '04',
    number: 4,
    title: 'TVs & Portáteis',
    tagline: 'Desempenho rápido para trabalhar e ecrã de cinema para relaxar.',
    inquiryLabel: 'Ver equipamentos',
    ctaTarget: 'group',
    ctaStyle: 'icon',
    targetFrames: 54,
    scrollCue: 'A seguir · Casas',
    manifestPath: '/frames/casa-tech/manifest.json',
    framesPath: '/frames/casa-tech',
    fallbackVideoPath: '/videos/casa-tech.mp4',
    mobileVideoUrl:
      'https://res.cloudinary.com/dwlfwnbt0/video/upload/c_limit,w_720,q_auto:good,vc_h264,ac_none/v1797961258/Laptop_opening_camera_dolly_out_5e2f1a6f_t0-4.6_ip6wke.mp4',
    posterPath: '/src/assets/images/universe_tech_1797608774324.jpg',
    ambientHue: 'amber',
    trackHeightVh: 165,
  },
  {
    kind: 'media',
    id: 'imoveis',
    index: '05',
    number: 5,
    title: 'Casas',
    tagline: 'Moradias Tipo 2 e Tipo 3 prontas a habitar. Conquiste a sua casa própria sem gastar demais.',
    inquiryLabel: 'Marcar visita',
    ctaTarget: 'whatsapp',
    ctaStyle: 'icon',
    targetFrames: 60,
    scrollCue: 'A seguir · Quem somos',
    manifestPath: '/frames/imoveis/manifest.json',
    framesPath: '/frames/imoveis',
    fallbackVideoPath: '/videos/imoveis.mp4',
    mobileVideoUrl:
      'https://res.cloudinary.com/dwlfwnbt0/video/upload/c_limit,w_720,q_auto:good,vc_h264,ac_none/v1797961247/casa_bguhrz.mp4',
    posterPath: '/src/assets/images/universe_casas_1797608772224.jpg',
    ambientHue: 'warm',
    trackHeightVh: 165,
  },
];

export const PRESENCE_SECTION = {
  kicker: 'Quem somos',
  title: 'Mais segurança e menos risco na hora de comprar.',
  summary:
    'O objetivo deste site e do Grupo VIP é simples: ligar quem quer comprar bem a quem responde pelo produto. Poupa procura, compara antes de decidir e fala com um negócio que tem morada fixa.',
} as const;

export const PRESENCE_PILLARS: PresencePillar[] = [
  {
    id: 'loja-fisica',
    title: 'Loja Física',
    description:
      'Existimos fora da internet. Se precisar de conferir o artigo ou tratar de suporte depois da compra, tem morada certa onde ir.',
  },
  {
    id: 'grupo-vip',
    title: 'Tudo num só Grupo',
    description:
      'Vantagem de acompanhar primeiro: chegam eletrodomésticos, acessórios e stock de boa saída a preços competitivos, antes de esgotarem.',
  },
  {
    id: 'atendimento-humano',
    title: 'Atendimento Direto',
    description:
      'Sem intermediários nem esperas longas. Confirma disponibilidade, tira dúvidas e fecha diretamente com quem responde pela venda.',
  },
];

export const CLOSING_STEPS: ClosingStep[] = [
  {
    index: '01',
    title: 'Escolha ou encomende',
    description:
      'Veja o que entra no grupo ou indique o artigo que procura para confirmarmos disponibilidade e o melhor valor.',
  },
  {
    index: '02',
    title: 'Valide os detalhes',
    description:
      'Receba fotos atuais, vídeo em funcionamento e o preço final fechado, sem surpresas nem custos escondidos.',
  },
  {
    index: '03',
    title: 'Confira antes de pagar',
    description:
      'Em Maputo e Matola, o pagamento só avança depois de testar na loja, na entrega ou na visita presencial.',
  },
];

export const FAQ_ITEMS: FaqItem[] = [
  {
    id: 'loja-fisica',
    question: 'Qual é a segurança e garantia da compra?',
    answer:
      'Trabalhamos com loja física na Cidade de Maputo e pagamento após verificação em Maputo e Matola. Em caso de dúvida ou assistência, responde sempre a mesma equipa.',
  },
  {
    id: 'precos',
    question: 'Porque os preços ficam no grupo e não no site?',
    answer:
      'O stock roda rápido e cada entrada chega com um custo próprio. No grupo acompanha sempre o valor mais atualizado e consegue aproveitar antes que o artigo saia.',
  },
  {
    id: 'mais-produtos',
    question: 'Que vantagens tenho ao entrar no Grupo VIP?',
    answer:
      'Recebe primeiro as novidades, incluindo eletrodomésticos e acessórios que não estão nesta página, compara preços com calma e garante prioridade nos artigos de maior procura.',
  },
  {
    id: 'pagamento-entrega',
    question: 'Como funcionam entregas, pagamento e pedidos?',
    answer:
      'Em Maputo e Matola paga no ato da entrega ou no levantamento. Para outras províncias coordenamos envio por transportadora e aceitamos encomendas específicas.',
  },
];

export const REQUEST_CATEGORIES = [
  'Smartphones',
  'Viaturas',
  'Gaming',
  'TVs & Portáteis',
  'Eletrodomésticos',
  'Casas',
  'Outro',
] as const;

export const CLOSING_CHAPTER: ClosingChapterConfig = {
  kind: 'closing',
  id: 'contacto',
  index: '06',
  number: 6,
  title: 'Quem entra primeiro escolhe melhor.',
  description:
    'Entrar é gratuito e sem compromisso. Acompanhe os melhores preços ou peça já o que procura.',
  ctaLabel: 'Entrar no Grupo VIP',
  footerCaption: 'Justino Multi-Service · Cidade de Maputo',
};

export const ALL_CHAPTERS: ChapterConfig[] = [...MEDIA_CHAPTERS, CLOSING_CHAPTER];
