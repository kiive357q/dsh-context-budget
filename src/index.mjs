import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  analyzeTranscript,
  estimateTokens,
  findProfile,
  mergeProfiles,
  validateCustomProfile,
} from './estimator.mjs';
import { scanDirectoryTokens } from './dir-scanner.mjs';

export const name = 'context-budget';
export const inject = ['webServer'];

function stateDir() {
  const base = process.env.DSH_HOME ?? fileURLToPath(new URL('../.local-state/', import.meta.url));
  return resolve(join(base, 'customizations', 'context-budget'));
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = 512 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const err = new Error('Payload too large');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const err = new Error('Invalid JSON');
    err.status = 400;
    throw err;
  }
}

export async function apply(ctx) {
  const allowedRoot = resolve(process.env.DSH_BUDGET_CWD || process.cwd());
  const dir = stateDir();
  const profilesFile = join(dir, 'profiles.json');
  let customProfiles = [];

  try {
    const saved = JSON.parse(await readFile(profilesFile, 'utf8'));
    if (Array.isArray(saved)) {
      customProfiles = saved.map((item) => {
        try { return validateCustomProfile(item); } catch { return null; }
      }).filter(Boolean);
    }
  } catch {
    // First boot uses defaults only.
  }

  const saveProfiles = async () => {
    await mkdir(dir, { recursive: true });
    await writeFile(profilesFile, JSON.stringify(customProfiles, null, 2), 'utf8');
  };

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/context-budget-api',
    handler: async (req, res) => {
      try {
        const url = new URL(req.url, 'http://127.0.0.1');
        const sub = url.pathname.slice('/context-budget-api'.length) || '/';

        if (req.method === 'GET' && sub === '/profiles') {
          sendJson(res, 200, { ok: true, profiles: mergeProfiles(customProfiles), customProfiles });
          return;
        }

        if (req.method === 'POST' && sub === '/profiles') {
          const body = await readJsonBody(req);
          const validated = validateCustomProfile(body);
          const idx = customProfiles.findIndex((p) => p.id === validated.id);
          if (idx >= 0) customProfiles[idx] = validated;
          else customProfiles.push(validated);
          await saveProfiles();
          sendJson(res, 200, { ok: true, profile: validated, profiles: mergeProfiles(customProfiles) });
          return;
        }

        if (req.method === 'DELETE' && sub === '/profiles') {
          const id = String(url.searchParams.get('id') || '').trim();
          const before = customProfiles.length;
          customProfiles = customProfiles.filter((p) => p.id !== id);
          if (customProfiles.length === before) {
            sendJson(res, 404, { ok: false, error: `Custom profile "${id}" not found` });
            return;
          }
          await saveProfiles();
          sendJson(res, 200, { ok: true, deleted: id, profiles: mergeProfiles(customProfiles) });
          return;
        }

        if (req.method === 'POST' && sub === '/estimate') {
          const body = await readJsonBody(req);
          if (Array.isArray(body.entries)) {
            sendJson(res, 200, { ok: true, ...analyzeTranscript(body.entries, body.modelId, customProfiles) });
            return;
          }
          const profile = findProfile(body.modelId, customProfiles);
          const tokens = estimateTokens(String(body.text || ''));
          const inputCostUsd = Number(((tokens / 1_000_000) * profile.inputPer1M).toFixed(6));
          sendJson(res, 200, {
            ok: true,
            modelId: profile.id,
            chars: String(body.text || '').length,
            tokens,
            pctOfWindow: Number(((tokens / profile.contextWindow) * 100).toFixed(2)),
            inputCostUsd,
          });
          return;
        }

        if (req.method === 'POST' && sub === '/scan-dir') {
          const body = await readJsonBody(req);
          const controller = new AbortController();
          res.once?.('close', () => controller.abort());
          if (res.destroyed) return;
          const out = await scanDirectoryTokens(body.path === '' ? '.' : body.path, {
            allowedRoot, signal: controller.signal, customProfiles,
            modelId: body.modelId, maxFiles: body.maxFiles,
            maxFileBytes: body.maxFileBytes, maxTotalBytes: body.maxTotalBytes,
            timeoutMs: body.timeoutMs,
          });
          if (!res.destroyed) sendJson(res, 200, out);
          return;
        }

        sendJson(res, 404, { ok: false, error: `Unknown endpoint: ${sub}` });
      } catch (error) {
        sendJson(res, error?.status ?? 400, { ok: false, error: String(error?.message ?? error) });
      }
    },
  }), 'context-budget: http api');

  ctx.inject(['commands'], (cmdCtx) => {
    const commands = cmdCtx.commands;
    if (!commands || typeof commands.register !== 'function') return;

    cmdCtx.effect(() => commands.register({
      name: 'budget',
      description: 'Estimate tokens & input cost for text: /budget [modelId] <text> (zero LLM tokens)',
      input: '[modelId] <text>',
      handler: async (inv) => {
        const raw = String(inv?.rawInput ?? '').trim();
        if (!raw) return { kind: 'error', text: 'Usage: /budget [modelId] <text to estimate>' };
        const all = mergeProfiles(customProfiles);
        const [first, ...rest] = raw.split(/\s+/);
        const hasProfile = all.some((p) => p.id === first);
        const profile = hasProfile ? findProfile(first, customProfiles) : findProfile('deepseek-chat', customProfiles);
        const text = hasProfile ? rest.join(' ') : raw;
        const tokens = estimateTokens(text);
        const pct = ((tokens / profile.contextWindow) * 100).toFixed(2);
        const cost = ((tokens / 1_000_000) * profile.inputPer1M).toFixed(6);
        return {
          kind: 'success',
          text: `${profile.label}: ~${tokens.toLocaleString()} tokens (${text.length} chars · ${pct}% of ${profile.contextWindow.toLocaleString()} ctx · est. input $${cost})`,
        };
      },
    }), 'context-budget: /budget');

    cmdCtx.effect(() => commands.register({
      name: 'models-cost',
      description: 'Display context window and per-1M token reference pricing table (zero tokens)',
      handler: async () => {
        const all = mergeProfiles(customProfiles);
        const lines = all.map(
          (p) => `• ${p.id}${p.custom ? ' [custom]' : ''}: ${(p.contextWindow / 1000).toFixed(0)}K ctx | in $${p.inputPer1M}/1M | out $${p.outputPer1M}/1M`,
        );
        return { kind: 'success', text: `Model Budgets (${all.length}):\n${lines.join('\n')}` };
      },
    }), 'context-budget: /models-cost');

    cmdCtx.effect(() => commands.register({
      name: 'dir-tokens',
      description: 'Scan a workspace directory to estimate total tokens & top largest files before prompting (zero tokens)',
      input: '[dirPath] [modelId]',
      handler: async (inv) => {
        const raw = String(inv?.rawInput ?? '').trim();
        const last = raw.split(/\s+/).at(-1);
        const hasModel = mergeProfiles(customProfiles).some(p => p.id === last);
        const path = hasModel ? raw.slice(0, -last.length).trim() : raw;
        const dirPath = path.replace(/^"(.*)"$/, '$1') || '.';
        try {
          const r = await scanDirectoryTokens(dirPath, {
            allowedRoot, modelId: hasModel ? last : undefined, customProfiles, signal: inv?.signal,
          });
          const top = r.topFiles.slice(0, 8).map((f) => `  • ${f.path}: ~${f.tokens.toLocaleString()} tok`);
          return {
            kind: 'success',
            text: [
              `Workspace Token Budget (${r.modelLabel}) · ${r.scannedFiles} files scanned (${r.skippedFiles} skipped, ${r.errors} errors)${r.stopReason ? " · partial " + r.stopReason : ""}`,
              `Total: ~${r.totalTokens.toLocaleString()} tokens (${r.pctOfWindow}% of ${r.contextWindow.toLocaleString()} ctx · est. input $${r.estInputCostUsd})`,
              top.length ? `Top files:\n${top.join('\n')}` : 'No text files found.',
            ].join('\n'),
          };
        } catch (err) {
          return { kind: 'error', text: `Directory scan failed: ${err.message}` };
        }
      },
    }), 'context-budget: /dir-tokens');
  });
}
