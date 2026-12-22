# Guia de Mídia Plug-and-Play — Justino Multi-Service (Vitrine 4D)

A Vitrine 4D foi preparada para transformar vídeos `.mp4` em sequências WebP ultraleves com física tátil de 60fps em telemóvel e computador.

## 1. Onde colocar os vídeos originais

Coloque os seus vídeos `.mp4` dentro da pasta `media-raw/` na raiz do projeto usando exatamente estes nomes:

| Universo | Ficheiro em `media-raw/` | Pasta gerada em `public/frames/` |
| :--- | :--- | :--- |
| **Celulares** (rotação na mão / estúdio) | `celulares-mao.mp4` | `public/frames/celulares/mao/` |
| **Carros** (exterior 360°) | `carros-exterior.mp4` | `public/frames/carros/exterior/` |
| **Carros** (interior opcional) | `carros-interior.mp4` | `public/frames/carros/interior/` |
| **Casas** (fachada / perspetiva) | `casas-fachada.mp4` | `public/frames/casas/fachada/` |
| **Tech** (estúdio / equipamentos) | `tech-estudio.mp4` | `public/frames/tech/estudio/` |

> **Dica de gravação:** vídeos curtos de **3 a 5 segundos** em movimento contínuo (orbitar devagar ou rodar o objeto com luz estável) produzem ~72 a 120 frames super fluidos e leves.

## 2. Como gerar os frames automaticamente

Depois de copiar os `.mp4` para `media-raw/`, execute:

```bash
npm run media:build
```

O script `scripts/build-frames.mjs` executa o FFmpeg automaticamente e gera:
- Frames **Desktop** (`1280px` largura, `24fps`, WebP qualidade `78`): `frame_001.webp`, `frame_002.webp`, ...
- Frames **Mobile** (`720px` largura, `24fps`, WebP qualidade `78`): `mobile/frame_001.webp`, ...
- **Poster instantâneo** (`poster.webp`) para carregamento LCP imediato.
- **Manifesto automático** (`public/frames/manifest.json`) lido em tempo real pela interface.

## 3. Modo Híbrido (Sem FFmpeg / Antes dos Vídeos)

Enquanto `public/frames/` estiver vazio, a vitrine ativa automaticamente o **Modo Híbrido 4D** usando os posters editoriais em alta resolução com paralaxe tátil, giroscópio/cursor e transições de enquadramento — sem nunca partir a interface.

## 4. Link do Grupo VIP

Configure o link de convite oficial do Grupo VIP no ficheiro `.env`:

```env
VITE_VIP_GROUP_URL="https://chat.whatsapp.com/SEU_CONVITE_AQUI"
```
