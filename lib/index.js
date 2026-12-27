// src/index.mjs
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join as join2, resolve as resolve2 } from "node:path";
import { fileURLToPath } from "node:url";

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
function mergeProfiles(customProfiles = []) {
  const map = new Map(MODEL_PROFILES.map((p) => [p.id, { ...p, custom: false }]));
  for (const p of Array.isArray(customProfiles) ? customProfiles : []) {
    if (p && typeof p.id === "string" && p.id.trim()) {
      map.set(p.id.trim(), {
        id: p.id.trim(),
        label: String(p.label || p.id).trim().slice(0, 64),
        contextWindow: Math.max(1024, Math.min(1e7, Number(p.contextWindow) || 128e3)),
        inputPer1M: Math.max(0, Number(p.inputPer1M) || 0),
        outputPer1M: Math.max(0, Number(p.outputPer1M) || 0),
        custom: true
      });
    }
  }
  return [...map.values()];
}
function validateCustomProfile(raw) {
  if (!raw || typeof raw !== "object") throw new Error("Profile must be an object");
  const id = String(raw.id || "").trim();
  if (!/^[a-z0-9][a-z0-9._-]{1,47}$/i.test(id)) {
    throw new Error("Model id must be 2-48 alphanumeric chars (.-_ allowed)");
  }
  const label = String(raw.label || id).trim().slice(0, 64);
  const contextWindow = Number(raw.contextWindow);
  if (!Number.isFinite(contextWindow) || contextWindow < 1024 || contextWindow > 1e7) {
    throw new Error("contextWindow must be between 1024 and 10000000");
  }
  const inputPer1M = Number(raw.inputPer1M ?? 0);
  const outputPer1M = Number(raw.outputPer1M ?? 0);
  if (!Number.isFinite(inputPer1M) || inputPer1M < 0 || !Number.isFinite(outputPer1M) || outputPer1M < 0) {
    throw new Error("Pricing must be non-negative numbers");
  }
  return {
    id,
    label,
    contextWindow: Math.round(contextWindow),
    inputPer1M: Number(inputPer1M.toFixed(4)),
    outputPer1M: Number(outputPer1M.toFixed(4)),
    custom: true
  };
}
function findProfile(id, customProfiles = []) {
  const all = mergeProfiles(customProfiles);
  return all.find((p) => p.id === id) ?? all[0];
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
function analyzeTranscript(entries, profileId = "deepseek-chat", customProfiles = []) {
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
        cumulative: running
      });
    }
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
    growthCurve,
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

// src/dir-scanner.mjs
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { extname, isAbsolute, join, sep, relative, resolve } from "node:path";
var IGNORED_DIRS = /* @__PURE__ */ new Set([
  ".git",
  "node_modules",
  ".venv",
  "venv",
  "__pycache__",
  ".cache",
  "dist",
  "build",
  ".next",
  ".nuxt",
  "target",
  "vendor",
  ".local-state"
]);
var BINARY_EXTS = /* @__PURE__ */ new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".bmp",
  ".svgz",
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
  ".tgz",
  ".7z",
  ".rar",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".bin",
  ".wasm",
  ".pyc",
  ".o",
  ".a",
  ".mp3",
  ".wav",
  ".ogg",
  ".mp4",
  ".mov",
  ".webm",
  ".avi",
  ".ttf",
  ".otf",
  ".woff",
  ".woff2",
  ".db",
  ".sqlite",
  ".sqlite3",
  ".gguf",
  ".onnx",
  ".pt",
  ".safetensors"
]);
function limit(value, fallback, ceiling) {
  if (value === void 0) return fallback;
  if (!Number.isSafeInteger(value) || value < 1) throw new Error("Invalid scan limit");
  return Math.min(value, ceiling);
}
function checkPath(path) {
  if (typeof path !== "string" || !path.trim() || path.includes("\0") || path.split(/[\\/]/).includes("..")) throw new Error("Invalid scan path");
  if (process.platform === "win32" && (/^[\\/]/.test(path) || /^[a-z]:($|[^\\/])/i.test(path) || path.replace(/^[a-z]:/i, "").includes(":") || path.split(/[\\/]/).some((p) => p !== "." && /[. ]$/.test(p)))) throw new Error("Invalid Windows path");
}
async function inspect(path) {
  const st = await lstat(path, { bigint: true });
  if (st.isSymbolicLink() || st.isFile() && st.nlink !== 1n || await realpath(path) !== path) return null;
  return st;
}
async function scanDirectoryTokens(targetDir = ".", options = {}) {
  checkPath(targetDir);
  const base = resolve(options.allowedRoot ?? targetDir);
  const root = options.allowedRoot === void 0 ? base : resolve(base, targetDir);
  const sub = relative(base, root);
  if (isAbsolute(sub) || sub.split(sep).includes("..") || join(base, sub) !== root) {
    throw new Error("Outside workspace");
  }
  const maxFiles = limit(options.maxFiles, 300, 1e3);
  const maxFileBytes = limit(options.maxFileBytes, 512 * 1024, 2 * 1024 ** 2);
  const maxTotalBytes = limit(options.maxTotalBytes, 16 * 1024 ** 2, 64 * 1024 ** 2);
  const deadline = performance.now() + limit(options.timeoutMs, 5e3, 3e4);
  const profile = findProfile(options.modelId || "deepseek-chat", options.customProfiles || []);
  const skipped = { ignored: 0, link: 0, special: 0, binary: 0, encoding: 0, oversized: 0 };
  const queue = [root];
  const files = [];
  let scannedFiles = 0, skippedFiles = 0, totalChars = 0, totalTokens = 0;
  let visitedEntries = 0, totalBytes = 0, bytesRead = 0, errors = 0;
  let stopReason = null;
  function stopped() {
    if (options.signal?.aborted) stopReason = "cancelled";
    else if (performance.now() >= deadline) stopReason = "timeout";
    return stopReason;
  }
  let current = base;
  for (const part of ["", ...sub.split(sep).filter(Boolean)]) {
    if (stopped()) break;
    current = join(current, part);
    const st = await inspect(current).catch(() => null);
    if (!st?.isDirectory() || part && IGNORED_DIRS.has(part.toLowerCase())) {
      throw new Error("Unavailable or excluded directory");
    }
  }
  async function consume(path, st) {
    if (BINARY_EXTS.has(extname(path).toLowerCase())) return "binary";
    if (st.size > maxFileBytes) return "oversized";
    const size = Number(st.size);
    if (size > maxTotalBytes - bytesRead) {
      stopReason = "maxTotalBytes";
      return;
    }
    const handle = await open(path, "r");
    const buf = Buffer.alloc(size);
    try {
      const actual = await handle.stat({ bigint: true });
      if (actual.dev !== st.dev || actual.ino !== st.ino || actual.size !== st.size || actual.nlink !== 1n || !actual.isFile()) throw new Error("File changed");
      for (let offset = 0; offset < size; ) {
        if (stopped()) return;
        const result = await handle.read(buf, offset, Math.min(size - offset, 65536), offset);
        if (!result.bytesRead) throw new Error("Short read");
        bytesRead += result.bytesRead;
        offset += result.bytesRead;
      }
    } finally {
      await handle.close();
    }
    if (stopped()) return;
    if (buf.includes(0)) return "binary";
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
    } catch {
      return "encoding";
    }
    if (/[\x01-\x08\x0e-\x1f\x7f]/.test(text)) return "binary";
    const tokens = estimateTokens(text);
    scannedFiles++;
    totalBytes += size;
    totalChars += text.length;
    totalTokens += tokens;
    files.push({ path: relative(root, path).split(sep).join("/"), bytes: size, chars: text.length, tokens });
  }
  for (const dir of queue) {
    if (stopped()) break;
    try {
      if (!(await inspect(dir))?.isDirectory()) {
        skipped.link++;
        continue;
      }
      for await (const entry of await opendir(dir)) {
        if (stopped()) break;
        if (visitedEntries >= 1e4) {
          stopReason = "maxEntries";
          break;
        }
        visitedEntries++;
        const path = join(dir, entry.name);
        try {
          const st = await inspect(path);
          if (!st) {
            skipped.link++;
            continue;
          }
          if (st.isDirectory()) {
            if (IGNORED_DIRS.has(entry.name.toLowerCase())) skipped.ignored++;
            else queue.push(path);
          } else if (st.isFile()) {
            if (scannedFiles >= maxFiles) {
              stopReason = "maxFiles";
              break;
            }
            const reason = await consume(path, st);
            if (stopReason) break;
            if (reason) {
              skipped[reason]++;
              skippedFiles++;
            }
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
  const pctOfWindow = Number((totalTokens / profile.contextWindow * 100).toFixed(1));
  const estInputCostUsd = Number((totalTokens / 1e6 * profile.inputPer1M).toFixed(5));
  return {
    ok: true,
    estimated: true,
    totalBytes,
    bytesRead,
    visitedEntries,
    skipped,
    errors,
    stopReason,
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
    topFiles
  };
}

// src/index.mjs
var name = "context-budget";
var inject = ["webServer"];
function stateDir() {
  const base = process.env.DSH_HOME ?? fileURLToPath(new URL("../.local-state/", import.meta.url));
  return resolve2(join2(base, "customizations", "context-budget"));
}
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
  const allowedRoot = resolve2(process.env.DSH_BUDGET_CWD || process.cwd());
  const dir = stateDir();
  const profilesFile = join2(dir, "profiles.json");
  let customProfiles = [];
  try {
    const saved = JSON.parse(await readFile(profilesFile, "utf8"));
    if (Array.isArray(saved)) {
      customProfiles = saved.map((item) => {
        try {
          return validateCustomProfile(item);
        } catch {
          return null;
        }
      }).filter(Boolean);
    }
  } catch {
  }
  const saveProfiles = async () => {
    await mkdir(dir, { recursive: true });
    await writeFile(profilesFile, JSON.stringify(customProfiles, null, 2), "utf8");
  };
  ctx.effect(() => ctx.webServer.register({
    kind: "prefix",
    path: "/context-budget-api",
    handler: async (req, res) => {
      try {
        const url = new URL(req.url, "http://127.0.0.1");
        const sub = url.pathname.slice("/context-budget-api".length) || "/";
        if (req.method === "GET" && sub === "/profiles") {
          sendJson(res, 200, { ok: true, profiles: mergeProfiles(customProfiles), customProfiles });
          return;
        }
        if (req.method === "POST" && sub === "/profiles") {
          const body = await readJsonBody(req);
          const validated = validateCustomProfile(body);
          const idx = customProfiles.findIndex((p) => p.id === validated.id);
          if (idx >= 0) customProfiles[idx] = validated;
          else customProfiles.push(validated);
          await saveProfiles();
          sendJson(res, 200, { ok: true, profile: validated, profiles: mergeProfiles(customProfiles) });
          return;
        }
        if (req.method === "DELETE" && sub === "/profiles") {
          const id = String(url.searchParams.get("id") || "").trim();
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
        if (req.method === "POST" && sub === "/estimate") {
          const body = await readJsonBody(req);
          if (Array.isArray(body.entries)) {
            sendJson(res, 200, { ok: true, ...analyzeTranscript(body.entries, body.modelId, customProfiles) });
            return;
          }
          const profile = findProfile(body.modelId, customProfiles);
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
        if (req.method === "POST" && sub === "/scan-dir") {
          const body = await readJsonBody(req);
          const controller = new AbortController();
          res.once?.("close", () => controller.abort());
          if (res.destroyed) return;
          const out = await scanDirectoryTokens(body.path === "" ? "." : body.path, {
            allowedRoot,
            signal: controller.signal,
            customProfiles,
            modelId: body.modelId,
            maxFiles: body.maxFiles,
            maxFileBytes: body.maxFileBytes,
            maxTotalBytes: body.maxTotalBytes,
            timeoutMs: body.timeoutMs
          });
          if (!res.destroyed) sendJson(res, 200, out);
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
        const all = mergeProfiles(customProfiles);
        const [first, ...rest] = raw.split(/\s+/);
        const hasProfile = all.some((p) => p.id === first);
        const profile = hasProfile ? findProfile(first, customProfiles) : findProfile("deepseek-chat", customProfiles);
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
        const all = mergeProfiles(customProfiles);
        const lines = all.map(
          (p) => `\u2022 ${p.id}${p.custom ? " [custom]" : ""}: ${(p.contextWindow / 1e3).toFixed(0)}K ctx | in $${p.inputPer1M}/1M | out $${p.outputPer1M}/1M`
        );
        return { kind: "success", text: `Model Budgets (${all.length}):
${lines.join("\n")}` };
      }
    }), "context-budget: /models-cost");
    cmdCtx.effect(() => commands.register({
      name: "dir-tokens",
      description: "Scan a workspace directory to estimate total tokens & top largest files before prompting (zero tokens)",
      input: "[dirPath] [modelId]",
      handler: async (inv) => {
        const raw = String(inv?.rawInput ?? "").trim();
        const last = raw.split(/\s+/).at(-1);
        const hasModel = mergeProfiles(customProfiles).some((p) => p.id === last);
        const path = hasModel ? raw.slice(0, -last.length).trim() : raw;
        const dirPath = path.replace(/^"(.*)"$/, "$1") || ".";
        try {
          const r = await scanDirectoryTokens(dirPath, {
            allowedRoot,
            modelId: hasModel ? last : void 0,
            customProfiles,
            signal: inv?.signal
          });
          const top = r.topFiles.slice(0, 8).map((f) => `  \u2022 ${f.path}: ~${f.tokens.toLocaleString()} tok`);
          return {
            kind: "success",
            text: [
              `Workspace Token Budget (${r.modelLabel}) \xB7 ${r.scannedFiles} files scanned (${r.skippedFiles} skipped, ${r.errors} errors)${r.stopReason ? " \xB7 partial " + r.stopReason : ""}`,
              `Total: ~${r.totalTokens.toLocaleString()} tokens (${r.pctOfWindow}% of ${r.contextWindow.toLocaleString()} ctx \xB7 est. input $${r.estInputCostUsd})`,
              top.length ? `Top files:
${top.join("\n")}` : "No text files found."
            ].join("\n")
          };
        } catch (err) {
          return { kind: "error", text: `Directory scan failed: ${err.message}` };
        }
      }
    }), "context-budget: /dir-tokens");
  });
}
export {
  apply,
  inject,
  name
};
//# sourceMappingURL=index.js.map
