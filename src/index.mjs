import { MODEL_PROFILES, analyzeTranscript, estimateTokens, findProfile } from './estimator.mjs';

export const name = 'context-budget';
export const inject = ['webServer'];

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
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: '/context-budget-api',
    handler: async (req, res) => {
      try {
        const sub = new URL(req.url, 'http://127.0.0.1').pathname.slice('/context-budget-api'.length) || '/';
        if (req.method === 'GET' && sub === '/profiles') {
          sendJson(res, 200, { ok: true, profiles: MODEL_PROFILES });
          return;
        }
        if (req.method === 'POST' && sub === '/estimate') {
          const body = await readJsonBody(req);
          if (Array.isArray(body.entries)) {
            sendJson(res, 200, { ok: true, ...analyzeTranscript(body.entries, body.modelId) });
            return;
          }
          const profile = findProfile(body.modelId);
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
        const [first, ...rest] = raw.split(/\s+/);
        const hasProfile = MODEL_PROFILES.some((p) => p.id === first);
        const profile = hasProfile ? findProfile(first) : findProfile('deepseek-chat');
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
        const lines = MODEL_PROFILES.map(
          (p) => `• ${p.id}: ${(p.contextWindow / 1000).toFixed(0)}K ctx | in $${p.inputPer1M}/1M | out $${p.outputPer1M}/1M`,
        );
        return { kind: 'success', text: `Reference Model Budgets:\n${lines.join('\n')}` };
      },
    }), 'context-budget: /models-cost');
  });
}
