/**
 * Safe workspace directory token budget scanner (Node host only).
 */

import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, join, relative, resolve } from 'node:path';
import { estimateTokens, findProfile } from './estimator.mjs';

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  '.cache',
  'dist',
  'build',
  '.next',
  '.nuxt',
  'target',
  'vendor',
  '.local-state',
]);

const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.svgz',
  '.pdf', '.zip', '.tar', '.gz', '.tgz', '.7z', '.rar',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.wasm', '.pyc', '.o', '.a',
  '.mp3', '.wav', '.ogg', '.mp4', '.mov', '.webm', '.avi',
  '.ttf', '.otf', '.woff', '.woff2', '.db', '.sqlite', '.sqlite3', '.gguf', '.onnx', '.pt', '.safetensors',
]);

function looksBinary(buf) {
  const len = Math.min(buf.length, 4096);
  for (let i = 0; i < len; i += 1) {
    if (buf[i] === 0) return true;
  }
  return false;
}

export async function scanDirectoryTokens(targetDir, options = {}) {
  const root = resolve(String(targetDir || process.cwd()));
  const maxFiles = Math.max(1, Math.min(1000, Number(options.maxFiles) || 300));
  const maxFileBytes = Math.max(1024, Math.min(2 * 1024 * 1024, Number(options.maxFileBytes) || 512 * 1024));
  const profile = findProfile(options.modelId || 'deepseek-chat', options.customProfiles || []);

  const st = await stat(root);
  if (!st.isDirectory()) {
    throw new Error('Target path is not a directory');
  }

  const queue = [root];
  const files = [];
  let scannedFiles = 0;
  let skippedFiles = 0;
  let truncated = false;
  let totalChars = 0;
  let totalTokens = 0;

  while (queue.length > 0) {
    const dir = queue.shift();
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        if (!IGNORED_DIRS.has(ent.name)) queue.push(full);
        continue;
      }
      if (!ent.isFile()) continue;
      if (scannedFiles >= maxFiles) {
        truncated = true;
        break;
      }
      const ext = extname(ent.name).toLowerCase();
      if (BINARY_EXTS.has(ext)) {
        skippedFiles += 1;
        continue;
      }
      let fstat;
      try {
        fstat = await stat(full);
      } catch {
        skippedFiles += 1;
        continue;
      }
      if (fstat.size > maxFileBytes) {
        skippedFiles += 1;
        continue;
      }
      let buf;
      try {
        buf = await readFile(full);
      } catch {
        skippedFiles += 1;
        continue;
      }
      if (looksBinary(buf)) {
        skippedFiles += 1;
        continue;
      }
      const text = buf.toString('utf8');
      const tokens = estimateTokens(text);
      scannedFiles += 1;
      totalChars += text.length;
      totalTokens += tokens;
      files.push({
        path: relative(root, full).replaceAll('\\', '/'),
        bytes: fstat.size,
        chars: text.length,
        tokens,
      });
    }
    if (truncated) break;
  }

  files.sort((a, b) => b.tokens - a.tokens);
  const topFiles = files.slice(0, 15);
  const pctOfWindow = Number(((totalTokens / profile.contextWindow) * 100).toFixed(1));
  const estInputCostUsd = Number(((totalTokens / 1_000_000) * profile.inputPer1M).toFixed(5));

  return {
    ok: true,
    root,
    modelId: profile.id,
    modelLabel: profile.label,
    contextWindow: profile.contextWindow,
    scannedFiles,
    skippedFiles,
    truncated,
    totalChars,
    totalTokens,
    pctOfWindow,
    estInputCostUsd,
    topFiles,
  };
}
