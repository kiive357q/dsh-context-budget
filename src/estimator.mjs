/**
 * Browser-safe & Node-safe CJK/code-aware token estimator, cost calculator, and compaction advisor.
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

export function findProfile(id) {
  return MODEL_PROFILES.find((p) => p.id === id) ?? MODEL_PROFILES[0];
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

export function analyzeTranscript(entries, profileId = 'deepseek-chat') {
  const profile = findProfile(profileId);
  const buckets = { user: 0, assistant: 0, tool: 0, reasoning: 0, other: 0 };
  for (const item of Array.isArray(entries) ? entries : []) {
    const { bucket, text } = extractEntryText(item);
    if (text) buckets[bucket] += estimateTokens(text);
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
