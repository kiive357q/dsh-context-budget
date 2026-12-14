// src/estimator.mjs
var MODEL_PROFILES = Object.freeze([
  { id: "deepseek-chat", label: "DeepSeek Chat / V3", contextWindow: 128e3, inputPer1M: 0.27, outputPer1M: 1.1 },
  { id: "deepseek-reasoner", label: "DeepSeek Reasoner / R1", contextWindow: 128e3, inputPer1M: 0.55, outputPer1M: 2.19 },
  { id: "claude-sonnet", label: "Claude Sonnet", contextWindow: 2e5, inputPer1M: 3, outputPer1M: 15 },
  { id: "claude-opus", label: "Claude Opus", contextWindow: 2e5, inputPer1M: 15, outputPer1M: 75 },
  { id: "gpt-4o", label: "GPT-4o / Codex", contextWindow: 128e3, inputPer1M: 2.5, outputPer1M: 10 },
  { id: "gemini-pro", label: "Gemini Pro", contextWindow: 1e6, inputPer1M: 1.25, outputPer1M: 10 },
  { id: "local-free", label: "Local NPU / GPU (Free)", contextWindow: 16384, inputPer1M: 0, outputPer1M: 0 }
]);
function findProfile(id) {
  return MODEL_PROFILES.find((p) => p.id === id) ?? MODEL_PROFILES[0];
}
function estimateTokens(text) {
  const s = String(text || "");
  if (!s) return 0;
  let cjk = 0;
  let codeSym = 0;
  let other = 0;
  for (let i = 0; i < s.length; i += 1) {
    const cp = s.charCodeAt(i);
    if (cp >= 19968 && cp <= 40959 || cp >= 12352 && cp <= 12543 || cp >= 44032 && cp <= 55215) {
      cjk += 1;
    } else if ("{}[]()<>;:=+-*/|&!@#$%^~`\\".includes(s[i])) {
      codeSym += 1;
    } else {
      other += 1;
    }
  }
  return Math.max(1, Math.ceil(cjk * 0.65 + codeSym * 0.55 + other * 0.27));
}
function extractEntryText(entry) {
  const ev = entry?.event ?? entry;
  if (!ev || typeof ev !== "object") return { bucket: "other", text: "" };
  const type = String(ev.type || "");
  const raw = ev.data ?? ev;
  const stringify = (v) => typeof v === "string" ? v : v ? JSON.stringify(v) : "";
  if (type.includes("user")) return { bucket: "user", text: stringify(raw.content ?? raw.text ?? raw) };
  if (type.includes("tool")) return { bucket: "tool", text: stringify(raw.output ?? raw.result ?? raw.arguments ?? raw) };
  if (type.includes("reason") || type.includes("think")) return { bucket: "reasoning", text: stringify(raw.text ?? raw.content ?? raw) };
  if (type.includes("assistant")) return { bucket: "assistant", text: stringify(raw.content ?? raw.text ?? raw) };
  if (ev.role === "user") return { bucket: "user", text: stringify(ev.content) };
  if (ev.role === "tool") return { bucket: "tool", text: stringify(ev.content) };
  if (ev.role === "assistant") return { bucket: "assistant", text: stringify(ev.content) };
  return { bucket: "other", text: "" };
}
function analyzeTranscript(entries, profileId = "deepseek-chat") {
  const profile = findProfile(profileId);
  const buckets = { user: 0, assistant: 0, tool: 0, reasoning: 0, other: 0 };
  for (const item of Array.isArray(entries) ? entries : []) {
    const { bucket, text } = extractEntryText(item);
    if (text) buckets[bucket] += estimateTokens(text);
  }
  const inputTokens = buckets.user + buckets.tool + buckets.other;
  const outputTokens = buckets.assistant + buckets.reasoning;
  const totalTokens = inputTokens + outputTokens;
  const utilizationPct = Number(Math.min(100, totalTokens / profile.contextWindow * 100).toFixed(1));
  const estimatedCostUsd = Number(
    (inputTokens / 1e6 * profile.inputPer1M + outputTokens / 1e6 * profile.outputPer1M).toFixed(5)
  );
  let health = "healthy";
  let advice = "Context window has comfortable headroom.";
  if (utilizationPct >= 80) {
    health = "critical";
    advice = "Context exceeds 80%: run /compact now or start a fresh session to avoid truncation.";
  } else if (utilizationPct >= 60) {
    health = "caution";
    advice = "Context above 60%: consider compacting soon before starting a multi-file task.";
  } else if (totalTokens > 8e3 && buckets.tool / Math.max(1, totalTokens) > 0.55) {
    advice = "Tool outputs occupy >55% of context. Prefer targeted reads or compact older tool logs.";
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
    advice
  };
}

// src/index.mjs
var name = "context-budget";
var inject = ["webServer"];
function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store"
  });
  res.end(body);
}
async function readJsonBody(req, maxBytes = 512 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const err = new Error("Payload too large");
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  if (!size) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const err = new Error("Invalid JSON");
    err.status = 400;
    throw err;
  }
}
async function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({
    kind: "prefix",
    path: "/context-budget-api",
    handler: async (req, res) => {
      try {
        const sub = new URL(req.url, "http://127.0.0.1").pathname.slice("/context-budget-api".length) || "/";
        if (req.method === "GET" && sub === "/profiles") {
          sendJson(res, 200, { ok: true, profiles: MODEL_PROFILES });
          return;
        }
        if (req.method === "POST" && sub === "/estimate") {
          const body = await readJsonBody(req);
          if (Array.isArray(body.entries)) {
            sendJson(res, 200, { ok: true, ...analyzeTranscript(body.entries, body.modelId) });
            return;
          }
          const profile = findProfile(body.modelId);
          const tokens = estimateTokens(String(body.text || ""));
          const inputCostUsd = Number((tokens / 1e6 * profile.inputPer1M).toFixed(6));
          sendJson(res, 200, {
            ok: true,
            modelId: profile.id,
            chars: String(body.text || "").length,
            tokens,
            pctOfWindow: Number((tokens / profile.contextWindow * 100).toFixed(2)),
            inputCostUsd
          });
          return;
        }
        sendJson(res, 404, { ok: false, error: `Unknown endpoint: ${sub}` });
      } catch (error) {
        sendJson(res, error?.status ?? 400, { ok: false, error: String(error?.message ?? error) });
      }
    }
  }), "context-budget: http api");
  ctx.inject(["commands"], (cmdCtx) => {
    const commands = cmdCtx.commands;
    if (!commands || typeof commands.register !== "function") return;
    cmdCtx.effect(() => commands.register({
      name: "budget",
      description: "Estimate tokens & input cost for text: /budget [modelId] <text> (zero LLM tokens)",
      input: "[modelId] <text>",
      handler: async (inv) => {
        const raw = String(inv?.rawInput ?? "").trim();
        if (!raw) return { kind: "error", text: "Usage: /budget [modelId] <text to estimate>" };
        const [first, ...rest] = raw.split(/\s+/);
        const hasProfile = MODEL_PROFILES.some((p) => p.id === first);
        const profile = hasProfile ? findProfile(first) : findProfile("deepseek-chat");
        const text = hasProfile ? rest.join(" ") : raw;
        const tokens = estimateTokens(text);
        const pct = (tokens / profile.contextWindow * 100).toFixed(2);
        const cost = (tokens / 1e6 * profile.inputPer1M).toFixed(6);
        return {
          kind: "success",
          text: `${profile.label}: ~${tokens.toLocaleString()} tokens (${text.length} chars \xB7 ${pct}% of ${profile.contextWindow.toLocaleString()} ctx \xB7 est. input $${cost})`
        };
      }
    }), "context-budget: /budget");
    cmdCtx.effect(() => commands.register({
      name: "models-cost",
      description: "Display context window and per-1M token reference pricing table (zero tokens)",
      handler: async () => {
        const lines = MODEL_PROFILES.map(
          (p) => `\u2022 ${p.id}: ${(p.contextWindow / 1e3).toFixed(0)}K ctx | in $${p.inputPer1M}/1M | out $${p.outputPer1M}/1M`
        );
        return { kind: "success", text: `Reference Model Budgets:
${lines.join("\n")}` };
      }
    }), "context-budget: /models-cost");
  });
}
export {
  apply,
  inject,
  name
};
//# sourceMappingURL=index.js.map
