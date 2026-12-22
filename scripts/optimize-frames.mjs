#!/usr/bin/env node
/**
 * Otimizador rápido de sequências de frames (PNG / JPG / WebP -> WebP leve)
 * sincronizando automaticamente manifest.json para manter as animações de scroll intactas.
 *
 * Exemplos:
 *   npm run media:optimize -- --dry-run
 *   npm run media:optimize -- --max-width=720 --quality=72
 *   npm run media:optimize -- --max-width=720 --quality=72 --step=2
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const FRAMES_ROOT = path.join(ROOT_DIR, 'public', 'frames');
const ROOT_MANIFEST_PATH = path.join(FRAMES_ROOT, 'manifest.json');
const CHAPTER_IDS = ['smartphones', 'viaturas', 'gaming', 'casa-tech', 'imoveis'];

function parseArgs(argv) {
  const opts = {
    maxWidth: 720,
    quality: 80,
    step: 1,
    dryRun: false,
  };
  for (const arg of argv) {
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg.startsWith('--max-width=')) {
      opts.maxWidth = Math.max(480, Math.min(1280, Number(arg.split('=')[1]) || 720));
    } else if (arg.startsWith('--quality=')) {
      opts.quality = Math.max(50, Math.min(95, Number(arg.split('=')[1]) || 80));
    } else if (arg.startsWith('--step=')) {
      opts.step = Math.max(1, Math.min(3, Math.floor(Number(arg.split('=')[1]) || 1)));
    }
  }
  return opts;
}

function listSequenceFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /^frame_\d+\.(png|jpe?g|webp)$/i.test(f))
    .sort();
}

function getDirBytes(dir, files) {
  return files.reduce((sum, f) => sum + fs.statSync(path.join(dir, f)).size, 0);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const rootManifest = fs.existsSync(ROOT_MANIFEST_PATH)
    ? JSON.parse(fs.readFileSync(ROOT_MANIFEST_PATH, 'utf8'))
    : { generatedAt: new Date().toISOString(), chapters: {} };

  let totalBefore = 0;
  let totalAfter = 0;

  for (const chapterId of CHAPTER_IDS) {
    const chDir = path.join(FRAMES_ROOT, chapterId);
    const files = listSequenceFiles(chDir);
    if (files.length === 0) continue;

    const beforeBytes = getDirBytes(chDir, files);
    totalBefore += beforeBytes;

    // Preserva sempre o primeiro e o último frame quando --step > 1 para o scroll fechar no ponto exato
    const selected = files.filter((_, i) => i % opts.step === 0 || i === files.length - 1);

    if (opts.dryRun) {
      console.log(
        `[dry-run] ${chapterId}: ${files.length} -> ${selected.length} frames (${(beforeBytes / 1024 / 1024).toFixed(2)} MB atual, maxWidth=${opts.maxWidth}px, q=${opts.quality})`
      );
      continue;
    }

    const tmpDir = path.join(chDir, '.opt-tmp');
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.mkdirSync(tmpDir, { recursive: true });

    selected.forEach((file, idx) => {
      const src = path.join(chDir, file);
      const outName = `frame_${String(idx + 1).padStart(3, '0')}.webp`;
      const dst = path.join(tmpDir, outName);
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-loglevel',
          'error',
          '-i',
          src,
          '-vf',
          `scale=min(${opts.maxWidth}\\,iw):-2:flags=lanczos`,
          '-c:v',
          'libwebp',
          '-q:v',
          String(opts.quality),
          '-preset',
          'picture',
          dst,
        ],
        { stdio: 'inherit' }
      );
    });

    // Substitui ficheiros antigos pelos WebP otimizados e renumerados
    for (const oldFile of files) {
      fs.unlinkSync(path.join(chDir, oldFile));
    }
    const newFiles = fs.readdirSync(tmpDir).sort();
    for (const f of newFiles) {
      fs.renameSync(path.join(tmpDir, f), path.join(chDir, f));
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });

    // Atualiza poster.webp e manifest.json (ContinuousShowcase lê frameCount dinamicamente)
    if (newFiles.length > 0) {
      fs.copyFileSync(path.join(chDir, newFiles[0]), path.join(chDir, 'poster.webp'));
    }

    const afterBytes = getDirBytes(chDir, newFiles);
    totalAfter += afterBytes;

    const chManifestPath = path.join(chDir, 'manifest.json');
    const manifest = fs.existsSync(chManifestPath)
      ? JSON.parse(fs.readFileSync(chManifestPath, 'utf8'))
      : { id: chapterId };
    manifest.generatedAt = new Date().toISOString();
    manifest.frameCount = newFiles.length;
    manifest.framesPath = `/frames/${chapterId}`;
    manifest.mobileFramesPath = `/frames/${chapterId}`;
    manifest.posterPath = newFiles.length > 0 ? `/frames/${chapterId}/poster.webp` : null;
    fs.writeFileSync(chManifestPath, JSON.stringify(manifest, null, 2) + '\n');
    rootManifest.chapters[chapterId] = manifest;

    console.log(
      `[media:optimize] ${chapterId}: ${files.length} -> ${newFiles.length} frames | ${(beforeBytes / 1024 / 1024).toFixed(2)} MB -> ${(afterBytes / 1024 / 1024).toFixed(2)} MB`
    );
  }

  if (!opts.dryRun) {
    rootManifest.generatedAt = new Date().toISOString();
    fs.writeFileSync(ROOT_MANIFEST_PATH, JSON.stringify(rootManifest, null, 2) + '\n');
    console.log(
      `\n[media:optimize] Total: ${(totalBefore / 1024 / 1024).toFixed(2)} MB -> ${(totalAfter / 1024 / 1024).toFixed(2)} MB`
    );
  }
}

main();
