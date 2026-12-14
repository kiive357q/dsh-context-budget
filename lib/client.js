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

// src/client.jsx
var import_jsx_runtime = require("react/jsx-runtime");
var PLUGIN_ID = "dsh-context-budget";
var TAB_KIND = "context-budget";
var inject = ["slots", "sessions"];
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
  const [modelId, setModelId] = (0, import_react.useState)("deepseek-chat");
  const [scratch, setScratch] = (0, import_react.useState)("");
  const analysis = analyzeTranscript(entries, modelId);
  const scratchTokens = estimateTokens(scratch);
  const profile = findProfile(modelId);
  const total = Math.max(1, analysis.totalTokens);
  const seg = (n) => `${Math.round(n / total * 100)}%`;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-panel", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-head", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: "Context Budget" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-row", children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("select", { "aria-label": "Model Profile", value: modelId, onChange: (e) => setModelId(e.target.value), children: MODEL_PROFILES.map((p) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("option", { value: p.id, children: p.label }, p.id)) }),
        onClose && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", onClick: onClose, children: "\xD7" })
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: `cb-meter cb-${analysis.health}`, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-row", style: { justifyContent: "space-between" }, children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: "Live Session Context" }),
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
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-meta", children: [
        "Est. session cost: ",
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("b", { children: [
          "$",
          analysis.estimatedCostUsd.toFixed(4)
        ] }),
        " \xB7 Remaining: ",
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("b", { children: analysis.remainingTokens.toLocaleString() }),
        " tok"
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "cb-advice", children: analysis.advice })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "cb-scratch", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("small", { children: "Scratchpad Token & Cost Counter (CJK + Code aware)" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("textarea", { rows: 4, value: scratch, onChange: (e) => setScratch(e.target.value), placeholder: "Paste prompt, code, or document to estimate tokens before sending..." }),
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
    style.textContent = ".cb-panel { padding:12px; color:#e6edf8; font:12px/1.5 system-ui,-apple-system,sans-serif; }\n.cb-head { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:10px; }\n.cb-row { display:flex; align-items:center; gap:6px; }\n.cb-panel select, .cb-panel textarea { background:#0e1524; color:#e6edf8; border:1px solid #ffffff28; border-radius:6px; padding:5px 8px; font:inherit; box-sizing:border-box; }\n.cb-panel textarea { width:100%; margin:6px 0; resize:vertical; }\n.cb-panel button { padding:4px 9px; border-radius:6px; border:1px solid #ffffff24; background:#192338; color:#e6edf8; cursor:pointer; font-size:11px; }\n.cb-meter { padding:10px; border-radius:9px; border:1px solid #ffffff1c; background:#11192a; margin-bottom:10px; }\n.cb-meter.cb-caution { border-color:#fbbf2466; }\n.cb-meter.cb-critical { border-color:#f8717188; background:#23131b; }\n.cb-bar { height:7px; border-radius:99px; background:#1f2c44; overflow:hidden; margin:7px 0; }\n.cb-bar > i { display:block; height:100%; background:linear-gradient(90deg,#34d399,#60a5fa); }\n.cb-critical .cb-bar > i { background:linear-gradient(90deg,#f59e0b,#ef4444); }\n.cb-stack-bar { height:6px; border-radius:99px; background:#1a2438; overflow:hidden; display:flex; margin-bottom:7px; }\n.cb-u { background:#60a5fa; } .cb-a { background:#34d399; } .cb-t { background:#fbbf24; } .cb-r { background:#c084fc; }\n.cb-legend { display:flex; flex-wrap:wrap; gap:8px; font-size:10px; color:#b7c5df; margin-bottom:6px; }\n.cb-dot { display:inline-block; width:7px; height:7px; border-radius:50%; margin-right:4px; }\n.cb-meta { font-size:11px; color:#9eb0cf; }\n.cb-advice { margin-top:6px; padding:6px 8px; border-radius:6px; background:#182438; color:#cbd8f0; font-size:11px; }\n.cb-scratch { padding:10px; border-radius:9px; border:1px solid #ffffff1a; background:#11192a; }\n.cb-scratch small { color:#93a6c8; font-size:10px; }\n.cb-mask { position:fixed; inset:0; z-index:9998; background:#00000070; display:grid; place-items:center; padding:16px; }\n.cb-modal { width:min(480px,100%); background:#0f1624; border:1px solid #2b3a59; border-radius:12px; box-shadow:0 16px 48px #000a; }\n.cb-tbtn { width:28px; height:28px; display:inline-grid; place-items:center; border:0; border-radius:6px; background:transparent; color:inherit; cursor:pointer; }\n.cb-tbtn:hover { background:#ffffff14; }\n";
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
      guide: [{ id: "context-budget", order: 19, title: () => "Context Budget", description: () => "Live context meter, CJK/code token breakdown & cost estimator", icon: GaugeIcon }]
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
