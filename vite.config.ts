import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

function resolveProductionSiteUrl(): string {
  const explicit =
    process.env.VITE_SITE_URL?.trim() ||
    (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL' ? process.env.APP_URL.trim() : '') ||
    process.env.URL?.trim() ||
    '';
  if (explicit && /^https?:\/\//i.test(explicit)) {
    return explicit.replace(/\/+$/, '');
  }
  const vercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercelProd) {
    return `https://${vercelProd.replace(/^https?:\/\//i, '').replace(/\/+$/, '')}`;
  }
  return '';
}

export default defineConfig(() => {
  const siteUrl = resolveProductionSiteUrl();

  return {
    plugins: [
      react(),
      tailwindcss(),
      // Automatically upgrades canonical, og:url, og:image, twitter:image & Schema.org URLs
      // whenever deployed on a custom domain (VITE_SITE_URL, Vercel production domain, or Netlify URL).
      {
        name: 'inject-production-domain-meta',
        transformIndexHtml(html: string): string {
          if (!siteUrl) return html;
          let out = html
            .replace(/content="\/og-justino\.jpg"/g, `content="${siteUrl}/og-justino.jpg"`)
            .replace(/"logo": "\/apple-touch-icon\.png"/g, `"logo": "${siteUrl}/apple-touch-icon.png"`)
            .replace(/"image": "\/og-justino\.jpg"/g, `"image": "${siteUrl}/og-justino.jpg"`)
            .replace(
              /"@type": "WebSite",\s*"name": "Justino Multi-Service",/,
              `"@type": "WebSite",\n            "name": "Justino Multi-Service",\n            "url": "${siteUrl}/",`
            )
            .replace(
              /"@type": "LocalBusiness",\s*"name": "Justino Multi-Service",/,
              `"@type": "LocalBusiness",\n            "name": "Justino Multi-Service",\n            "url": "${siteUrl}/",`
            );
          if (!out.includes('rel="canonical"')) {
            out = out.replace(
              '<meta property="og:type" content="website" />',
              `<link rel="canonical" href="${siteUrl}/" />\n    <meta property="og:url" content="${siteUrl}/" />\n    <meta property="og:type" content="website" />`
            );
          }
          return out;
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react', 'gsap', 'lenis'],
    },
    build: {
      emptyOutDir: true,
      target: 'es2020',
      cssMinify: true,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/react-dom') || id.includes('node_modules/react/')) {
              return 'vendor-react';
            }
            if (id.includes('node_modules/gsap') || id.includes('node_modules/lenis')) {
              return 'vendor-motion';
            }
          },
        },
      },
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
