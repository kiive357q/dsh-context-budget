/**
 * Safe workspace directory token budget scanner (Node host only).
 */

import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { extname, isAbsolute, join, sep, relative, resolve } from 'node:path';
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

function limit(value, fallback, ceiling) {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1) throw new Error('Invalid scan limit');
  return Math.min(value, ceiling);
}

function checkPath(path) {
  if (typeof path !== 'string' || !path.trim() || path.includes('\0')
      || path.split(/[\\/]/).includes('..')) throw new Error('Invalid scan path');
  if (process.platform === 'win32' && (
    /^[\\/]/.test(path) || /^[a-z]:($|[^\\/])/i.test(path)
    || path.replace(/^[a-z]:/i, '').includes(':')
    || path.split(/[\\/]/).some(p => p !== '.' && /[. ]$/.test(p))
  )) throw new Error('Invalid Windows path');
}

async function inspect(path) {
  const st = await lstat(path, { bigint: true });
  if (st.isSymbolicLink() || (st.isFile() && st.nlink !== 1n)
      || await realpath(path) !== path) return null;
  return st;
}

export async function scanDirectoryTokens(targetDir = '.', options = {}) {
  checkPath(targetDir);
  const base = resolve(options.allowedRoot ?? targetDir);
  const root = options.allowedRoot === undefined ? base : resolve(base, targetDir);
  const sub = relative(base, root);
  if (isAbsolute(sub) || sub.split(sep).includes('..') || join(base, sub) !== root) {
    throw new Error('Outside workspace');
  }
  const maxFiles = limit(options.maxFiles, 300, 1000);
  const maxFileBytes = limit(options.maxFileBytes, 512 * 1024, 2 * 1024 ** 2);
  const maxTotalBytes = limit(options.maxTotalBytes, 16 * 1024 ** 2, 64 * 1024 ** 2);
  const deadline = performance.now() + limit(options.timeoutMs, 5000, 30000);
  const profile = findProfile(options.modelId || 'deepseek-chat', options.customProfiles || []);
  const skipped = { ignored: 0, link: 0, special: 0, binary: 0, encoding: 0, oversized: 0 };
  const queue = [root];
  const files = [];
  let scannedFiles = 0, skippedFiles = 0, totalChars = 0, totalTokens = 0;
  let visitedEntries = 0, totalBytes = 0, bytesRead = 0, errors = 0;
  let stopReason = null;
  function stopped() {
    if (options.signal?.aborted) stopReason = 'cancelled';
    else if (performance.now() >= deadline) stopReason = 'timeout';
    return stopReason;
  }
  let current = base;
  for (const part of ['', ...sub.split(sep).filter(Boolean)]) {
    if (stopped()) break;
    current = join(current, part);
    const st = await inspect(current).catch(() => null);
    if (!st?.isDirectory() || (part && IGNORED_DIRS.has(part.toLowerCase()))) {
      throw new Error('Unavailable or excluded directory');
    }
  }

  async function consume(path, st) {
    if (BINARY_EXTS.has(extname(path).toLowerCase())) return 'binary';
    if (st.size > maxFileBytes) return 'oversized';
    const size = Number(st.size);
    if (size > maxTotalBytes - bytesRead) {
      stopReason = 'maxTotalBytes';
      return;
    }
    const handle = await open(path, 'r');
    const buf = Buffer.alloc(size);
    try {
      const actual = await handle.stat({ bigint: true });
      if (actual.dev !== st.dev || actual.ino !== st.ino || actual.size !== st.size
          || actual.nlink !== 1n || !actual.isFile()) throw new Error('File changed');
      for (let offset = 0; offset < size;) {
        if (stopped()) return;
        const result = await handle.read(buf, offset, Math.min(size - offset, 65536), offset);
        if (!result.bytesRead) throw new Error('Short read');
        bytesRead += result.bytesRead;
        offset += result.bytesRead;
      }
    } finally {
      await handle.close();
    }
    if (stopped()) return;
    if (buf.includes(0)) return 'binary';
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    } catch {
      return 'encoding';
    }
    if (/[\x01-\x08\x0e-\x1f\x7f]/.test(text)) return 'binary';
    const tokens = estimateTokens(text);
    scannedFiles++;
    totalBytes += size;
    totalChars += text.length;
    totalTokens += tokens;
    files.push({ path: relative(root, path).split(sep).join('/'), bytes: size, chars: text.length, tokens });
  }

  for (const dir of queue) {
    if (stopped()) break;
    try {
      if (!(await inspect(dir))?.isDirectory()) { skipped.link++; continue; }
      for await (const entry of await opendir(dir)) {
        if (stopped()) break;
        if (visitedEntries >= 10000) { stopReason = 'maxEntries'; break; }
        visitedEntries++;
        const path = join(dir, entry.name);
        try {
          const st = await inspect(path);
          if (!st) { skipped.link++; continue; }
          if (st.isDirectory()) {
            if (IGNORED_DIRS.has(entry.name.toLowerCase())) skipped.ignored++;
            else queue.push(path);
          } else if (st.isFile()) {
            if (scannedFiles >= maxFiles) { stopReason = 'maxFiles'; break; }
            const reason = await consume(path, st);
            if (stopReason) break;
            if (reason) { skipped[reason]++; skippedFiles++; }
          } else skipped.special++;
        } catch {
          errors++;
        }
      }
    } catch {
      errors++;
    }
  }
  stopped();

  files.sort((a, b) => b.tokens - a.tokens);
  const topFiles = files.slice(0, 15);
  const pctOfWindow = Number(((totalTokens / profile.contextWindow) * 100).toFixed(1));
  const estInputCostUsd = Number(((totalTokens / 1_000_000) * profile.inputPer1M).toFixed(5));

  return {
    ok: true,
    estimated: true, totalBytes, bytesRead, visitedEntries, skipped, errors, stopReason,
    root,
    modelId: profile.id,
    modelLabel: profile.label,
    contextWindow: profile.contextWindow,
    scannedFiles,
    skippedFiles,
    truncated: Boolean(stopReason),
    totalChars,
    totalTokens,
    pctOfWindow,
    estInputCostUsd,
    topFiles,
  };
}
