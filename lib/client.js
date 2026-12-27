window.__ModuleLoader__.load({id:"dsh-context-budget",factory:(require)=>{var module={exports:{}};var exports=module.exports;
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client.jsx
var client_exports = {};
__export(client_exports, {
  apply: () => apply,
  inject: () => inject
});
module.exports = __toCommonJS(client_exports);
var import_react = __toESM(require("react"), 1);
var import_react_dom = require("react-dom");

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
function buildSparklinePath(curve, width = 260, height = 56) {
  const pts = Array.isArray(curve) ? curve : [];
  if (!pts.length) return { line: "", area: "", maxVal: 0 };
  const maxVal = Math.max(1, pts[pts.length - 1].cumulative);
  const padX = 4;
  const padY = 5;
  const innerW = Math.max(1, width - padX * 2);
  const innerH = Math.max(1, height - padY * 2);
  const coords = pts.map((p, i) => {
    const x = pts.length === 1 ? width - padX : padX + i / (pts.length - 1) * innerW;
    const y = padY + (1 - p.cumulative / maxVal) * innerH;
    return [Number(x.toFixed(1)), Number(y.toFixed(1))];
  });
  if (coords.length === 1) {
    coords.unshift([padX, Number((height - padY).toFixed(1))]);
  }
  const line = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x},${y}`).join(" ");
  const baseY = Number((height - padY).toFixed(1));
  const area = `${line} L${coords[coords.length - 1][0]},${baseY} L${coords[0][0]},${baseY} Z`;
  return { line, area, maxVal };
}

// src/client.jsx
var import_jsx_runtime = require("react/jsx-runtime");
var PLUGIN_ID = "dsh-context-budget";
var TAB_KIND = "context-budget";
var LANG_KEY = "dsh-context-budget:lang";
var inject = ["slots", "sessions"];
var I18N = {
  en: {
    title: "Context Budget",
    tabLive: "Live",
    tabDir: "Folder Scan",
    tabModels: "Pricing",
    liveLabel: "Live Session Context",
    sparkTitle: "Per-event Token Growth",
    estCost: "Est. session cost:",
    remaining: "Remaining:",
    scratchTitle: "Scratchpad Token & Cost Counter (CJK + Code aware)",
    scratchPh: "Paste prompt, code, or document to estimate tokens before sending...",
    dirPh: "Workspace folder path (blank = workspace root)",
    scanBtn: "Scan Folder",
    scanning: "Scanning...",
    topFiles: "Largest Files by Token Count",
    addProfile: "Add / Override Model Pricing",
    saveProfile: "Save Model",
    deleteBtn: "Delete"
  },
  zh: {
    title: "\u4E0A\u4E0B\u6587\u9884\u7B97\u53F0",
    tabLive: "\u5B9E\u65F6\u4F1A\u8BDD",
    tabDir: "\u76EE\u5F55\u626B\u63CF",
    tabModels: "\u6A21\u578B\u5B9A\u4EF7",
    liveLabel: "\u5F53\u524D\u4F1A\u8BDD\u4E0A\u4E0B\u6587\u5360\u7528",
    sparkTitle: "\u6BCF\u6B65 Token \u7D2F\u8BA1\u589E\u957F\u66F2\u7EBF",
    estCost: "\u9884\u4F30\u4F1A\u8BDD\u82B1\u8D39\uFF1A",
    remaining: "\u5269\u4F59\u989D\u5EA6\uFF1A",
    scratchTitle: "\u8349\u7A3F Token \u4E0E\u8D39\u7528\u901F\u7B97\uFF08\u9002\u914D\u4E2D\u82F1\u6587\u4E0E\u4EE3\u7801\uFF09",
    scratchPh: "\u7C98\u8D34\u5F85\u53D1\u9001\u63D0\u793A\u8BCD\u3001\u4EE3\u7801\u6216\u6587\u6863\uFF0C\u5B9E\u65F6\u9884\u4F30 Token \u4E0E\u8D39\u7528...",
    dirPh: "\u9879\u76EE\u76EE\u5F55\u8DEF\u5F84\uFF08\u7559\u7A7A\u626B\u63CF\u5DE5\u4F5C\u533A\u6839\u76EE\u5F55\uFF09",
    scanBtn: "\u626B\u63CF\u76EE\u5F55",
    scanning: "\u626B\u63CF\u4E2D...",
    topFiles: "Token \u6D88\u8017\u6700\u5927\u6587\u4EF6\u6392\u884C",
    addProfile: "\u65B0\u589E / \u8986\u76D6\u81EA\u5B9A\u4E49\u6A21\u578B\u5355\u4EF7",
    saveProfile: "\u4FDD\u5B58\u6A21\u578B",
    deleteBtn: "\u5220\u9664"
  }
};
function detectLang() {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === "en" || saved === "zh") return saved;
  } catch {
  }
  return typeof navigator !== "undefined" && /^zh/i.test(navigator.language || "") ? "zh" : "en";
}
function makeModalStore() {
  let open = false;
  const ls = /* @__PURE__ */ new Set();
  return {
    getSnapshot: () => open,
    subscribe: (fn) => {
      ls.add(fn);
      return () => ls.delete(fn);
    },
    toggle: () => {
      open = !open;
      ls.forEach((fn) => fn());
    },
    close: () => {
      open = false;
      ls.forEach((fn) => fn());
    }
  };
}
function makeTranscriptStore(ctx) {
  let entries = [];
  let binding;
  let offBinding = () => {
  };
  const listeners = /* @__PURE__ */ new Set();
  const emit = () => {
    listeners.forEach((fn) => fn());
  };
  const sync = () => {
    try {
      const list = ctx.sessions?.list?.getSnapshot?.()?.byId ?? {};
      const id = Object.values(list).find((x) => (x?.retainedBy?.mainView ?? 0) > 0)?.id;
      const next = id ? ctx.sessions?.binding?.(id) : void 0;
      if (next !== binding) {
        offBinding();
        binding = next;
        offBinding = binding?.eventSource?.subscribe?.(sync) ?? (() => {
        });
      }
      entries = binding?.eventSource?.getSnapshot?.()?.entries ?? [];
      emit();
    } catch {
    }
  };
  const offList = ctx.sessions?.list?.subscribe?.(sync) ?? (() => {
  });
  sync();
  return {
    getSnapshot: () => entries,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    dispose: () => {
      offList();
      offBinding();
      listeners.clear();
    }
  };
}
function GaugeIcon() {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", { width: "16", height: "16", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "1.9", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M12 14l4-4" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M3.34 19a10 10 0 1 1 17.32 0" })
  ] });
}
function BudgetPanel({ transcriptStore, onClose }) {
  const entries = (0, import_react.useSyncExternalStore)(transcriptStore.subscribe, transcriptStore.getSnapshot, transcriptStore.getSnapshot);
  const [lang, setLang] = (0, import_react.useState)(detectLang);
  const [tab, setTab] = (0, import_react.useState)("live");
  const [profiles, setProfiles] = (0, import_react.useState)([...MODEL_PROFILES]);
  const [customProfiles, setCustomProfiles] = (0, import_react.useState)([]);
  const [modelId, setModelId] = (0, import_react.useState)("deepseek-chat");
  const [scratch, setScratch] = (0, import_react.useState)("");
  const [dirPath, setDirPath] = (0, import_react.useState)("");
  const [dirRes, setDirRes] = (0, import_react.useState)(null);
  const [scanning, setScanning] = (0, import_react.useState)(false);
  const [mId, setMId] = (0, import_react.useState)("");
  const [mLabel, setMLabel] = (0, import_react.useState)("");
  const [mCtx, setMCtx] = (0, import_react.useState)("128000");
  const [mIn, setMIn] = (0, import_react.useState)("0.5");
  const [mOut, setMOut] = (0, import_react.useState)("2.0");
  const [notice, setNotice] = (0, import_react.useState)("");
  const t = I18N[lang] || I18N.en;
  const toggleLang = () => {
    const next = lang === "zh" ? "en" : "zh";
    setLang(next);
    try {
      localStorage.setItem(LANG_KEY, next);
    } catch {
    }
  };
  const loadProfiles = (0, import_react.useCallback)(async () => {
    try {
      const r = await fetch("/context-budget-api/profiles").then((x) => x.json());
      if (r.ok) {
        setProfiles(r.profiles || [...MODEL_PROFILES]);
        setCustomProfiles(r.customProfiles || []);
      }
    } catch {
    }
  }, []);
  (0, import_react.useEffect)(() => {
    loadProfiles();
  }, [loadProfiles]);
  const runDirScan = async (e) => {
    e.preventDefault();
    setDirRes(null);
    setScanning(true);
    setNotice("");
    try {
      const r = await fetch("/context-budget-api/scan-dir", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: dirPath.trim() || void 0, modelId })
      }).then((x) => x.json());
      if (r.ok) setDirRes(r);
      else setNotice(r.error || "Scan failed");
    } catch (err) {
      setNotice(err.message);
    } finally {
      setScanning(false);
    }
  };
  const saveModel = async (e) => {
    e.preventDefault();
    if (!mId.trim()) return;
    const r = await fetch("/context-budget-api/profiles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: mId.trim(),
        label: mLabel.trim() || mId.trim(),
        contextWindow: Number(mCtx),
        inputPer1M: Number(mIn),
        outputPer1M: Number(mOut)
      })
    }).then((x) => x.json());
    if (r.ok) {
      setMId("");
      setMLabel("");
      setNotice(`Saved ${r.profile.id}`);
      await loadProfiles();
    } else {
      setNotice(r.error || "Failed to save profile");
    }
  };
  const deleteModel = async (id) => {
    const r = await fetch(`/context-budget-api/profiles?id=${encodeURIComponent(id)}`, { method: "DELETE" }).then((x) => x.json());
    if (r.ok) {
      setNotice(`Removed ${id}`);
      await loadProfiles();
    }
  };
  const analysis = analyzeTranscript(entries, modelId, customProfiles);
  const spark = buildSparklinePath(analysis.growthCurve, 260, 52);
  const scratchTokens = estimateTokens(scratch);
  const profile = findProfile(modelId, customProfiles);
  const total = Math.max(1, analysis.totalTokens);
  const seg = (n) => `${Math.round(n / total * 100)}%`;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-panel", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-head", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: t.title }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-row", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", onClick: toggleLang, children: lang === "zh" ? "EN" : "\u4E2D\u6587" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("select", { "aria-label": "Model Profile", value: modelId, onChange: (e) => setModelId(e.target.value), children: profiles.map((p) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: p.id, children: p.label }, p.id)) }),
        onClose && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", onClick: onClose, children: "\xD7" })
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-tabs", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", "aria-pressed": tab === "live", onClick: () => setTab("live"), children: t.tabLive }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", "aria-pressed": tab === "dir", onClick: () => setTab("dir"), children: t.tabDir }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", { type: "button", "aria-pressed": tab === "models", onClick: () => setTab("models"), children: [
        t.tabModels,
        " (",
        profiles.length,
        ")"
      ] })
    ] }),
    tab === "live" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: `cb-meter cb-${analysis.health}`, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-row", style: { justifyContent: "space-between" }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: t.liveLabel }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("b", { children: [
            analysis.totalTokens.toLocaleString(),
            " / ",
            profile.contextWindow.toLocaleString(),
            " (",
            analysis.utilizationPct,
            "%)"
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "cb-bar", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("i", { style: { width: `${analysis.utilizationPct}%` } }) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-stack-bar", title: "User / Assistant / Tools / Reasoning", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "cb-u", style: { width: seg(analysis.buckets.user) } }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "cb-a", style: { width: seg(analysis.buckets.assistant) } }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "cb-t", style: { width: seg(analysis.buckets.tool) } }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "cb-r", style: { width: seg(analysis.buckets.reasoning) } })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-legend", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("i", { className: "cb-dot cb-u" }),
            "User ",
            analysis.buckets.user
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("i", { className: "cb-dot cb-a" }),
            "Asst ",
            analysis.buckets.assistant
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("i", { className: "cb-dot cb-t" }),
            "Tool ",
            analysis.buckets.tool
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("i", { className: "cb-dot cb-r" }),
            "Think ",
            analysis.buckets.reasoning
          ] })
        ] }),
        spark.line && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-spark-wrap", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("small", { children: [
            t.sparkTitle,
            " (",
            analysis.growthCurve.length,
            " steps)"
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", { viewBox: "0 0 260 52", className: "cb-spark", "aria-label": "Token growth sparkline", children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: spark.area, fill: "rgba(96,165,250,0.16)" }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: spark.line, fill: "none", stroke: "#60a5fa", strokeWidth: "1.8", strokeLinejoin: "round" })
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-meta", children: [
          t.estCost,
          " ",
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("b", { children: [
            "$",
            analysis.estimatedCostUsd.toFixed(4)
          ] }),
          " \xB7 ",
          t.remaining,
          " ",
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("b", { children: analysis.remainingTokens.toLocaleString() }),
          " tok"
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "cb-advice", children: analysis.advice })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-scratch", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("small", { children: t.scratchTitle }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("textarea", { rows: 4, value: scratch, onChange: (e) => setScratch(e.target.value), placeholder: t.scratchPh }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-meta", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("b", { children: [
            "~",
            scratchTokens.toLocaleString()
          ] }),
          " tokens \xB7 ",
          scratch.length.toLocaleString(),
          " chars \xB7 Est. input ",
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("b", { children: [
            "$",
            (scratchTokens / 1e6 * profile.inputPer1M).toFixed(5)
          ] })
        ] })
      ] })
    ] }),
    tab === "dir" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-scratch", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", { className: "cb-row", onSubmit: runDirScan, style: { marginBottom: 8 }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "cb-input", value: dirPath, onChange: (e) => setDirPath(e.target.value), placeholder: t.dirPh }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "submit", className: "cb-primary", disabled: scanning, children: scanning ? t.scanning : t.scanBtn })
      ] }),
      dirRes && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-meta", style: { marginBottom: 6 }, children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("b", { children: [
            "~",
            dirRes.totalTokens.toLocaleString()
          ] }),
          " tokens (",
          dirRes.pctOfWindow,
          "% ctx \xB7 $",
          dirRes.estInputCostUsd,
          ") \xB7 ",
          dirRes.scannedFiles,
          " files (",
          dirRes.skippedFiles,
          " skipped, ",
          dirRes.errors,
          " errors) ",
          dirRes.stopReason && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("b", { children: [
            " \xB7 partial (",
            dirRes.stopReason,
            ")"
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("small", { children: t.topFiles }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "cb-file-list", children: (dirRes.topFiles || []).map((f) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-file-row", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "cb-fpath", children: f.path }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("b", { children: [
            "~",
            f.tokens.toLocaleString()
          ] })
        ] }, f.path)) })
      ] })
    ] }),
    tab === "models" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-scratch", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("form", { className: "cb-form", onSubmit: saveModel, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("small", { children: t.addProfile }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-grid2", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "cb-input", value: mId, onChange: (e) => setMId(e.target.value), placeholder: "model-id" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "cb-input", value: mLabel, onChange: (e) => setMLabel(e.target.value), placeholder: "Display Label" })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-grid3", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "cb-input", value: mCtx, onChange: (e) => setMCtx(e.target.value), placeholder: "Ctx Window" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "cb-input", value: mIn, onChange: (e) => setMIn(e.target.value), placeholder: "In $/1M" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("input", { className: "cb-input", value: mOut, onChange: (e) => setMOut(e.target.value), placeholder: "Out $/1M" })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "submit", className: "cb-primary", children: t.saveProfile })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "cb-file-list", style: { marginTop: 8 }, children: profiles.map((p) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-file-row", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("b", { children: p.id }),
          " ",
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("small", { children: [
            Math.round(p.contextWindow / 1e3),
            "K \xB7 $",
            p.inputPer1M,
            "/$",
            p.outputPer1M
          ] })
        ] }),
        p.custom && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", onClick: () => deleteModel(p.id), children: t.deleteBtn })
      ] }, p.id)) })
    ] }),
    notice && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "cb-notice", children: notice })
  ] });
}
function ModalHost({ store, transcriptStore }) {
  const open = (0, import_react.useSyncExternalStore)(store.subscribe, store.getSnapshot, store.getSnapshot);
  if (!open) return null;
  return (0, import_react_dom.createPortal)(
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "cb-mask", onPointerDown: (e) => {
      if (e.target === e.currentTarget) store.close();
    }, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "cb-modal", children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(BudgetPanel, { transcriptStore, onClose: store.close }) }) }),
    document.body
  );
}
function ToolbarBtn({ onOpen }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "cb-tbtn", title: "Context Budget & Token Estimator", "aria-label": "Context Budget", onClick: onOpen, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(GaugeIcon, {}) });
}
function apply(ctx) {
  const modal = makeModalStore();
  const transcriptStore = makeTranscriptStore(ctx);
  ctx.effect(() => () => transcriptStore.dispose(), "context-budget: cleanup");
  ctx.effect(() => {
    const style = document.createElement("style");
    style.dataset.plugin = PLUGIN_ID;
    style.textContent = '.cb-panel { padding:12px; color:#e6edf8; font:12px/1.5 system-ui,-apple-system,sans-serif; }\r\n.cb-head { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px; }\r\n.cb-row { display:flex; align-items:center; gap:6px; }\r\n.cb-tabs { display:flex; gap:6px; margin-bottom:8px; }\r\n.cb-tabs button[aria-pressed="true"] { background:#60a5fa26; border-color:#60a5fa; color:#bfdbfe; }\r\n.cb-panel select, .cb-panel textarea, .cb-input { background:#0e1524; color:#e6edf8; border:1px solid #ffffff28; border-radius:6px; padding:5px 8px; font:inherit; box-sizing:border-box; }\r\n.cb-input { flex:1; min-width:0; }\r\n.cb-panel textarea { width:100%; margin:6px 0; resize:vertical; }\r\n.cb-panel button { padding:4px 9px; border-radius:6px; border:1px solid #ffffff24; background:#192338; color:#e6edf8; cursor:pointer; font-size:11px; }\r\n.cb-primary { background:#2563eb33!important; border-color:#60a5fa88!important; color:#bfdbfe!important; }\r\n.cb-meter { padding:10px; border-radius:9px; border:1px solid #ffffff1c; background:#11192a; margin-bottom:10px; }\r\n.cb-meter.cb-caution { border-color:#fbbf2466; }\r\n.cb-meter.cb-critical { border-color:#f8717188; background:#23131b; }\r\n.cb-bar { height:7px; border-radius:99px; background:#1f2c44; overflow:hidden; margin:7px 0; }\r\n.cb-bar > i { display:block; height:100%; background:linear-gradient(90deg,#34d399,#60a5fa); }\r\n.cb-critical .cb-bar > i { background:linear-gradient(90deg,#f59e0b,#ef4444); }\r\n.cb-stack-bar { height:6px; border-radius:99px; background:#1a2438; overflow:hidden; display:flex; margin-bottom:7px; }\r\n.cb-u { background:#60a5fa; } .cb-a { background:#34d399; } .cb-t { background:#fbbf24; } .cb-r { background:#c084fc; }\r\n.cb-legend { display:flex; flex-wrap:wrap; gap:8px; font-size:10px; color:#b7c5df; margin-bottom:6px; }\r\n.cb-dot { display:inline-block; width:7px; height:7px; border-radius:50%; margin-right:4px; }\r\n.cb-spark-wrap { margin:6px 0; padding:5px 7px; border-radius:6px; background:#0c1322; border:1px solid #ffffff14; }\r\n.cb-spark-wrap small { display:block; color:#93a6c8; font-size:10px; margin-bottom:2px; }\r\n.cb-spark { width:100%; height:52px; display:block; }\r\n.cb-meta { font-size:11px; color:#9eb0cf; }\r\n.cb-advice { margin-top:6px; padding:6px 8px; border-radius:6px; background:#182438; color:#cbd8f0; font-size:11px; }\r\n.cb-scratch { padding:10px; border-radius:9px; border:1px solid #ffffff1a; background:#11192a; }\r\n.cb-scratch small { color:#93a6c8; font-size:10px; }\r\n.cb-form { display:flex; flex-direction:column; gap:6px; }\r\n.cb-grid2 { display:grid; grid-template-columns:1fr 1fr; gap:6px; }\r\n.cb-grid3 { display:grid; grid-template-columns:1fr 1fr 1fr; gap:6px; }\r\n.cb-file-list { display:flex; flex-direction:column; gap:4px; max-height:220px; overflow-y:auto; margin-top:6px; }\r\n.cb-file-row { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:4px 7px; border-radius:6px; background:#0d1424; border:1px solid #ffffff12; font-size:11px; }\r\n.cb-fpath { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-family:ui-monospace,Consolas,monospace; }\r\n.cb-notice { margin-top:8px; padding:6px 8px; border-radius:6px; background:#1c2940; color:#93c5fd; font-size:11px; }\r\n.cb-mask { position:fixed; inset:0; z-index:9998; background:#00000070; display:grid; place-items:center; padding:16px; }\r\n.cb-modal { width:min(520px,100%); background:#0f1624; border:1px solid #2b3a59; border-radius:12px; box-shadow:0 16px 48px #000a; }\r\n.cb-tbtn { width:28px; height:28px; display:inline-grid; place-items:center; border:0; border-radius:6px; background:transparent; color:inherit; cursor:pointer; }\r\n.cb-tbtn:hover { background:#ffffff14; }\r\n';
    document.head.appendChild(style);
    return () => style.remove();
  }, "context-budget: styles");
  ctx.effect(() => {
    const tabs = ctx.get("sidebarRightTabs");
    if (!tabs || typeof tabs.register !== "function") return () => {
    };
    return tabs.register({
      id: PLUGIN_ID,
      kind: TAB_KIND,
      priority: "extension",
      title: () => "Budget",
      guide: [{ id: "context-budget", order: 19, title: () => "Context Budget", description: () => "Live context meter, growth sparkline, folder scanner & custom pricing", icon: GaugeIcon }]
    });
  }, "context-budget: right tab");
  ctx.effect(() => ctx.slots.inject("sidebar.right.pane.tab", () => ctx.slots.register(
    { name: "sidebar.right.pane.tab", key: PLUGIN_ID },
    () => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(BudgetPanel, { transcriptStore })
  )), "context-budget: tab body");
  ctx.effect(() => ctx.slots.inject("shell.overlay", () => ctx.slots.register(
    { name: "shell.overlay", id: "context-budget-modal", order: 41, inject: () => ({ store: modal, transcriptStore }) },
    ModalHost
  )), "context-budget: modal");
  ctx.effect(() => ctx.slots.inject("conversation.input.right", () => ctx.slots.register(
    { name: "conversation.input.right", id: "context-budget-trigger", order: 82, inject: () => ({ onOpen: modal.toggle }) },
    ToolbarBtn
  )), "context-budget: trigger");
}
return module.exports;}});
//# sourceMappingURL=client.js.map
