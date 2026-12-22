#!/usr/bin/env node
/**
 * Pipeline automático Vídeo (.mp4) -> Sequências WebP por capítulo + poster.webp + manifest.json
 *
 * Capítulos suportados:
 *   smartphones | viaturas | gaming | casa-tech | imoveis
 *
 * Uso:
 *   1. Coloque os vídeos em media-raw/{id}.mp4 (ou public/videos/{id}.mp4)
 *      Ex.: media-raw/smartphones.mp4, media-raw/viaturas.mp4, media-raw/gaming.mp4,
 *           media-raw/casa-tech.mp4, media-raw/imoveis.mp4
 *   2. Execute: npm run media:build
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT_DIR, 'media-raw');
const PUBLIC_VIDEOS_DIR = path.join(ROOT_DIR, 'public', 'videos');
const OUTPUT_ROOT = path.join(ROOT_DIR, 'public', 'frames');
const ROOT_MANIFEST_PATH = path.join(OUTPUT_ROOT, 'manifest.json');

const CHAPTER_IDS = ['smartphones', 'viaturas', 'gaming', 'casa-tech', 'imoveis'];
const DEFAULT_FPS = 12;
const TARGET_FRAMES = Math.max(
  30,
  Math.min(90, Number(process.env.MEDIA_TARGET_FRAMES || 54))
);
const WEBP_QUALITY = '78';

function getVideoDurationSec(inputPath) {
  try {
    const out = execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        inputPath,
      ],
      { encoding: 'utf8' }
    ).trim();
    const sec = Number(out);
    return Number.isFinite(sec) && sec > 0 ? sec : null;
  } catch {
    return null;
  }
}

function computeOptimizedFps(inputPath) {
  const duration = getVideoDurationSec(inputPath);
  if (!duration) return DEFAULT_FPS;
  const computed = TARGET_FRAMES / duration;
  return Number(Math.max(6, Math.min(15, computed)).toFixed(2));
}

function isFfmpegAvailable() {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function cleanWebpFiles(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir)) {
    if (entry.endsWith('.webp')) {
      fs.unlinkSync(path.join(dir, entry));
    }
  }
}

function listFrames(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /^frame_\d+\.webp$/.test(f))
    .sort();
}

function runFfmpeg(args) {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
}

function resolveVideoForChapter(chapterId) {
  const candidates = [
    path.join(RAW_DIR, `${chapterId}.mp4`),
    path.join(PUBLIC_VIDEOS_DIR, `${chapterId}.mp4`),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function resolvePublicVideoUrl(chapterId) {
  const publicFile = path.join(PUBLIC_VIDEOS_DIR, `${chapterId}.mp4`);
  return fs.existsSync(publicFile) ? `/videos/${chapterId}.mp4` : null;
}

function main() {
  fs.mkdirSync(RAW_DIR, { recursive: true });
  fs.mkdirSync(PUBLIC_VIDEOS_DIR, { recursive: true });
  fs.mkdirSync(OUTPUT_ROOT, { recursive: true });

  const hasFfmpeg = isFfmpegAvailable();
  const rootManifest = {
    generatedAt: new Date().toISOString(),
    fps: DEFAULT_FPS,
    targetFrames: TARGET_FRAMES,
    chapters: {},
  };

  let processedCount = 0;

  for (const chapterId of CHAPTER_IDS) {
    const chapterDir = path.join(OUTPUT_ROOT, chapterId);
    const mobileDir = path.join(chapterDir, 'mobile');
    const chapterManifestPath = path.join(chapterDir, 'manifest.json');
    fs.mkdirSync(chapterDir, { recursive: true });

    const inputPath = resolveVideoForChapter(chapterId);
    const publicVideoUrl = resolvePublicVideoUrl(chapterId);

    if (inputPath && hasFfmpeg) {
      const chapterFps = computeOptimizedFps(inputPath);
      fs.mkdirSync(mobileDir, { recursive: true });
      cleanWebpFiles(chapterDir);
      cleanWebpFiles(mobileDir);

      console.log(
        `[media:build] Processando ${path.basename(inputPath)} (${chapterFps}fps, alvo ~${TARGET_FRAMES} frames) -> public/frames/${chapterId}/`
      );

      // 1. Desktop frames (até 1280px sem upscaling, FPS adaptativo, libwebp q=78)
      runFfmpeg([
        '-i',
        inputPath,
        '-vf',
        `fps=${chapterFps},scale=min(1280\\,iw):-2:flags=lanczos`,
        '-frames:v',
        String(TARGET_FRAMES),
        '-c:v',
        'libwebp',
        '-q:v',
        WEBP_QUALITY,
        '-preset',
        'picture',
        path.join(chapterDir, 'frame_%03d.webp'),
      ]);

      // 2. Mobile frames: só cria pasta /mobile se o vídeo original tiver largura > 720px
      // (evita duplicar centenas de ficheiros idênticos quando o vídeo já é 720p vertical)
      let sourceWidth = 0;
      try {
        const wOut = execFileSync(
          'ffprobe',
          ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width', '-of', 'csv=p=0', inputPath],
          { encoding: 'utf8' }
        ).trim();
        sourceWidth = Number(wOut) || 0;
      } catch {
        sourceWidth = 0;
      }

      let resolvedMobileFramesPath = `/frames/${chapterId}`;
      if (sourceWidth > 720) {
        fs.mkdirSync(mobileDir, { recursive: true });
        runFfmpeg([
          '-i',
          inputPath,
          '-vf',
          `fps=${chapterFps},scale=min(720\\,iw):-2:flags=lanczos`,
          '-frames:v',
          String(TARGET_FRAMES),
          '-c:v',
          'libwebp',
          '-q:v',
          WEBP_QUALITY,
          '-preset',
          'picture',
          path.join(mobileDir, 'frame_%03d.webp'),
        ]);
        resolvedMobileFramesPath = `/frames/${chapterId}/mobile`;
      } else if (fs.existsSync(mobileDir)) {
        fs.rmSync(mobileDir, { recursive: true, force: true });
      }

      // 3. Poster LCP instantâneo (frame_001.webp -> poster.webp)
      const firstFrame = path.join(chapterDir, 'frame_001.webp');
      const posterPath = path.join(chapterDir, 'poster.webp');
      if (fs.existsSync(firstFrame)) {
        fs.copyFileSync(firstFrame, posterPath);
      }

      const frames = listFrames(chapterDir);
      const chapterManifest = {
        id: chapterId,
        generatedAt: new Date().toISOString(),
        fps: chapterFps,
        frameCount: frames.length,
        framesPath: `/frames/${chapterId}`,
        mobileFramesPath: resolvedMobileFramesPath,
        posterPath: frames.length > 0 ? `/frames/${chapterId}/poster.webp` : null,
        videoPath: publicVideoUrl,
      };

      fs.writeFileSync(chapterManifestPath, JSON.stringify(chapterManifest, null, 2) + '\n');
      rootManifest.chapters[chapterId] = chapterManifest;
      processedCount += 1;
      console.log(
        `[media:build]   ✓ ${frames.length} frames gerados (${sourceWidth > 720 ? '+ mobile dedicado' : 'reutilizado em mobile sem duplicados'} + poster.webp + manifest.json)`
      );
    } else {
      // Preserva frames já existentes ou grava manifesto vazio (HTTP 200 sem erros 404)
      const existingFrames = listFrames(chapterDir);
      const hasPoster = fs.existsSync(path.join(chapterDir, 'poster.webp'));
      const hasMobileFrames = listFrames(mobileDir).length > 0;
      const chapterManifest = {
        id: chapterId,
        generatedAt: new Date().toISOString(),
        fps: DEFAULT_FPS,
        frameCount: existingFrames.length,
        framesPath: `/frames/${chapterId}`,
        mobileFramesPath: hasMobileFrames ? `/frames/${chapterId}/mobile` : `/frames/${chapterId}`,
        posterPath: hasPoster ? `/frames/${chapterId}/poster.webp` : null,
        videoPath: publicVideoUrl,
      };
      fs.writeFileSync(chapterManifestPath, JSON.stringify(chapterManifest, null, 2) + '\n');
      rootManifest.chapters[chapterId] = chapterManifest;
    }
  }

  fs.writeFileSync(ROOT_MANIFEST_PATH, JSON.stringify(rootManifest, null, 2) + '\n');

  if (processedCount === 0) {
    console.log(
      '[media:build] Nenhum .mp4 novo encontrado em media-raw/{smartphones,viaturas,gaming,casa-tech,imoveis}.mp4.\n' +
        'Manifestos por capítulo atualizados (modo híbrido / estúdio limpo ativo).'
    );
  } else {
    console.log(`\n[media:build] Concluído: ${processedCount} capítulo(s) processado(s).`);
  }
}

main();
