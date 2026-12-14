/**
 * Browser-safe & Node-safe CJK/code-aware token estimator, growth-curve analyzer,
 * SVG sparkline path builder, and custom model profile calculator.
 */

export const MODEL_PROFILES = Object.freeze([
  { id: 'deepseek-chat', label: 'DeepSeek Chat / V3', contextWindow: 128000, inputPer1M: 0.27, outputPer1M: 1.10 },
  { id: 'deepseek-reasoner', label: 'DeepSeek Reasoner / R1', contextWindow: 128000, inputPer1M: 0.55, outputPer1M: 2.19 },
  { id: 'claude-sonnet', label: 'Claude Sonnet', contextWindow: 200000, inputPer1M: 3.00, outputPer1M: 15.00 },
  { id: 'claude-opus', label: 'Claude Opus', contextWindow: 200000, inputPer1M: 15.00, outputPer1M: 75.00 },
  { id: 'gpt-4o', label: 'GPT-4o / Codex', contextWindow: 128000, inputPer1M: 2.50, outputPer1M: 10.00 },
  { id: 'gemini-pro', label: 'Gemini Pro', contextWindow: 1000000, inputPer1M: 1.25, outputPer1M: 10.00 },
  { id: 'local-free', label: 'Local NPU / GPU (Free)', contextWindow: 16384, inputPer1M: 0, outputPer1M: 0 },
]);

export function mergeProfiles(customProfiles = []) {
  const map = new Map(MODEL_PROFILES.map((p) => [p.id, { ...p, custom: false }]));
  for (const p of Array.isArray(customProfiles) ? customProfiles : []) {
    if (p && typeof p.id === 'string' && p.id.trim()) {
      map.set(p.id.trim(), {
        id: p.id.trim(),
        label: String(p.label || p.id).trim().slice(0, 64),
        contextWindow: Math.max(1024, Math.min(10_000_000, Number(p.contextWindow) || 128000)),
        inputPer1M: Math.max(0, Number(p.inputPer1M) || 0),
        outputPer1M: Math.max(0, Number(p.outputPer1M) || 0),
        custom: true,
      });
    }
  }
  return [...map.values()];
}

export function validateCustomProfile(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Profile must be an object');
  const id = String(raw.id || '').trim();
  if (!/^[a-z0-9][a-z0-9._-]{1,47}$/i.test(id)) {
    throw new Error('Model id must be 2-48 alphanumeric chars (.-_ allowed)');
  }
  const label = String(raw.label || id).trim().slice(0, 64);
  const contextWindow = Number(raw.contextWindow);
  if (!Number.isFinite(contextWindow) || contextWindow < 1024 || contextWindow > 10_000_000) {
    throw new Error('contextWindow must be between 1024 and 10000000');
  }
  const inputPer1M = Number(raw.inputPer1M ?? 0);
  const outputPer1M = Number(raw.outputPer1M ?? 0);
  if (!Number.isFinite(inputPer1M) || inputPer1M < 0 || !Number.isFinite(outputPer1M) || outputPer1M < 0) {
    throw new Error('Pricing must be non-negative numbers');
  }
  return {
    id,
    label,
    contextWindow: Math.round(contextWindow),
    inputPer1M: Number(inputPer1M.toFixed(4)),
    outputPer1M: Number(outputPer1M.toFixed(4)),
    custom: true,
  };
}

export function findProfile(id, customProfiles = []) {
  const all = mergeProfiles(customProfiles);
  return all.find((p) => p.id === id) ?? all[0];
}

/**
 * Estimates BPE tokens more accurately than chars/4 on mixed CJK + English + Code text.
 */
export function estimateTokens(text) {
  const s = String(text || '');
  if (!s) return 0;
  let cjk = 0;
  let codeSym = 0;
  let other = 0;
  for (let i = 0; i < s.length; i += 1) {
    const cp = s.charCodeAt(i);
    if ((cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3040 && cp <= 0x30ff) || (cp >= 0xac00 && cp <= 0xd7af)) {
      cjk += 1;
    } else if ('{}[]()<>;:=+-*/|&!@#$%^~`\\'.includes(s[i])) {
      codeSym += 1;
    } else {
      other += 1;
    }
  }
  return Math.max(1, Math.ceil(cjk * 0.65 + codeSym * 0.55 + other * 0.27));
}

function extractEntryText(entry) {
  const ev = entry?.event ?? entry;
  if (!ev || typeof ev !== 'object') return { bucket: 'other', text: '' };
  const type = String(ev.type || '');
  const raw = ev.data ?? ev;
  const stringify = (v) => (typeof v === 'string' ? v : v ? JSON.stringify(v) : '');

  if (type.includes('user')) return { bucket: 'user', text: stringify(raw.content ?? raw.text ?? raw) };
  if (type.includes('tool')) return { bucket: 'tool', text: stringify(raw.output ?? raw.result ?? raw.arguments ?? raw) };
  if (type.includes('reason') || type.includes('think')) return { bucket: 'reasoning', text: stringify(raw.text ?? raw.content ?? raw) };
  if (type.includes('assistant')) return { bucket: 'assistant', text: stringify(raw.content ?? raw.text ?? raw) };
  if (ev.role === 'user') return { bucket: 'user', text: stringify(ev.content) };
  if (ev.role === 'tool') return { bucket: 'tool', text: stringify(ev.content) };
  if (ev.role === 'assistant') return { bucket: 'assistant', text: stringify(ev.content) };
  return { bucket: 'other', text: '' };
}

export function analyzeTranscript(entries, profileId = 'deepseek-chat', customProfiles = []) {
  const profile = findProfile(profileId, customProfiles);
  const buckets = { user: 0, assistant: 0, tool: 0, reasoning: 0, other: 0 };
  const growthCurve = [];
  let running = 0;

  for (const item of Array.isArray(entries) ? entries : []) {
    const { bucket, text } = extractEntryText(item);
    if (text) {
      const delta = estimateTokens(text);
      buckets[bucket] += delta;
      running += delta;
      growthCurve.push({
        step: growthCurve.length + 1,
        bucket,
        delta,
        cumulative: running,
      });
    }
  }
  const inputTokens = buckets.user + buckets.tool + buckets.other;
  const outputTokens = buckets.assistant + buckets.reasoning;
  const totalTokens = inputTokens + outputTokens;
  const utilizationPct = Number(Math.min(100, (totalTokens / profile.contextWindow) * 100).toFixed(1));
  const estimatedCostUsd = Number(
    ((inputTokens / 1_000_000) * profile.inputPer1M + (outputTokens / 1_000_000) * profile.outputPer1M).toFixed(5),
  );

  let health = 'healthy';
  let advice = 'Context window has comfortable headroom.';
  if (utilizationPct >= 80) {
    health = 'critical';
    advice = 'Context exceeds 80%: run /compact now or start a fresh session to avoid truncation.';
  } else if (utilizationPct >= 60) {
    health = 'caution';
    advice = 'Context above 60%: consider compacting soon before starting a multi-file task.';
  } else if (totalTokens > 8000 && buckets.tool / Math.max(1, totalTokens) > 0.55) {
    advice = 'Tool outputs occupy >55% of context. Prefer targeted reads or compact older tool logs.';
  }

  return {
    profile,
    buckets,
    growthCurve,
    inputTokens,
    outputTokens,
    totalTokens,
    remainingTokens: Math.max(0, profile.contextWindow - totalTokens),
    utilizationPct,
    estimatedCostUsd,
    health,
    advice,
  };
}

export function buildSparklinePath(curve, width = 260, height = 56) {
  const pts = Array.isArray(curve) ? curve : [];
  if (!pts.length) return { line: '', area: '', maxVal: 0 };
  const maxVal = Math.max(1, pts[pts.length - 1].cumulative);
  const padX = 4;
  const padY = 5;
  const innerW = Math.max(1, width - padX * 2);
  const innerH = Math.max(1, height - padY * 2);

  const coords = pts.map((p, i) => {
    const x = pts.length === 1 ? width - padX : padX + (i / (pts.length - 1)) * innerW;
    const y = padY + (1 - p.cumulative / maxVal) * innerH;
    return [Number(x.toFixed(1)), Number(y.toFixed(1))];
  });
  if (coords.length === 1) {
    coords.unshift([padX, Number((height - padY).toFixed(1))]);
  }
  const line = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x},${y}`).join(' ');
  const baseY = Number((height - padY).toFixed(1));
  const area = `${line} L${coords[coords.length - 1][0]},${baseY} L${coords[0][0]},${baseY} Z`;
  return { line, area, maxVal };
}
