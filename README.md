# Justino Multi-Service — Showroom 3D

Showroom interativo 3D/4D da **Justino Multi-Service** (Loja física na Cidade de Maputo e Grupo VIP diário no WhatsApp para smartphones, computadores, TVs, gaming, eletrodomésticos, viaturas e casas).

## Desenvolvimento local

```bash
npm install
npm run dev
```

## Build de produção (Vercel / Cloudflare / Netlify)

```bash
npm run build
```

- **Favicons, PWA & Identidade de Domínio**: `public/favicon.svg`, `public/favicon.ico`, `public/favicon-96x96.png`, `public/apple-touch-icon.png`, `public/site.webmanifest` e dados estruturados `WebSite` + `LocalBusiness` (Google Site Name & OpenGraph).
- **Variáveis opcionais (`.env`)**:
  - `VITE_SITE_URL`: URL canónico do domínio personalizado (detetado automaticamente no Vercel via `VERCEL_PROJECT_PRODUCTION_URL` se omitido).
  - `VITE_VIP_GROUP_URL`: Link oficial de convite para o Grupo VIP do WhatsApp.
  - `VITE_MEDIA_BASE_URL`: Prefixo opcional de CDN / Cloudflare R2 para `/frames/*`.
