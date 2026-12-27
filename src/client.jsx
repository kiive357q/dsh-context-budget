import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import {
  MODEL_PROFILES,
  analyzeTranscript,
  buildSparklinePath,
  estimateTokens,
  findProfile,
} from './estimator.mjs';

const PLUGIN_ID = 'dsh-context-budget';
const TAB_KIND = 'context-budget';
const LANG_KEY = 'dsh-context-budget:lang';
export const inject = ['slots', 'sessions'];

const I18N = {
  en: {
    title: 'Context Budget',
    tabLive: 'Live',
    tabDir: 'Folder Scan',
    tabModels: 'Pricing',
    liveLabel: 'Live Session Context',
    sparkTitle: 'Per-event Token Growth',
    estCost: 'Est. session cost:',
    remaining: 'Remaining:',
    scratchTitle: 'Scratchpad Token & Cost Counter (CJK + Code aware)',
    scratchPh: 'Paste prompt, code, or document to estimate tokens before sending...',
    dirPh: 'Workspace folder path (blank = workspace root)',
    scanBtn: 'Scan Folder',
    scanning: 'Scanning...',
    topFiles: 'Largest Files by Token Count',
    addProfile: 'Add / Override Model Pricing',
    saveProfile: 'Save Model',
    deleteBtn: 'Delete',
  },
  zh: {
    title: '上下文预算台',
    tabLive: '实时会话',
    tabDir: '目录扫描',
    tabModels: '模型定价',
    liveLabel: '当前会话上下文占用',
    sparkTitle: '每步 Token 累计增长曲线',
    estCost: '预估会话花费：',
    remaining: '剩余额度：',
    scratchTitle: '草稿 Token 与费用速算（适配中英文与代码）',
    scratchPh: '粘贴待发送提示词、代码或文档，实时预估 Token 与费用...',
    dirPh: '项目目录路径（留空扫描工作区根目录）',
    scanBtn: '扫描目录',
    scanning: '扫描中...',
    topFiles: 'Token 消耗最大文件排行',
    addProfile: '新增 / 覆盖自定义模型单价',
    saveProfile: '保存模型',
    deleteBtn: '删除',
  },
};

function detectLang() {
  try {
    const saved = localStorage.getItem(LANG_KEY);
    if (saved === 'en' || saved === 'zh') return saved;
  } catch {}
  return typeof navigator !== 'undefined' && /^zh/i.test(navigator.language || '') ? 'zh' : 'en';
}

function makeModalStore() {
  let open = false;
  const ls = new Set();
  return {
    getSnapshot: () => open,
    subscribe: (fn) => { ls.add(fn); return () => ls.delete(fn); },
    toggle: () => { open = !open; ls.forEach((fn) => fn()); },
    close: () => { open = false; ls.forEach((fn) => fn()); },
  };
}

function makeTranscriptStore(ctx) {
  let entries = [];
  let binding;
  let offBinding = () => {};
  const listeners = new Set();
  const emit = () => { listeners.forEach((fn) => fn()); };

  const sync = () => {
    try {
      const list = ctx.sessions?.list?.getSnapshot?.()?.byId ?? {};
      const id = Object.values(list).find((x) => (x?.retainedBy?.mainView ?? 0) > 0)?.id;
      const next = id ? ctx.sessions?.binding?.(id) : undefined;
      if (next !== binding) {
        offBinding();
        binding = next;
        offBinding = binding?.eventSource?.subscribe?.(sync) ?? (() => {});
      }
      entries = binding?.eventSource?.getSnapshot?.()?.entries ?? [];
      emit();
    } catch {}
  };

  const offList = ctx.sessions?.list?.subscribe?.(sync) ?? (() => {});
  sync();
  return {
    getSnapshot: () => entries,
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    dispose: () => { offList(); offBinding(); listeners.clear(); },
  };
}

function GaugeIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 14l4-4" />
      <path d="M3.34 19a10 10 0 1 1 17.32 0" />
    </svg>
  );
}

function BudgetPanel({ transcriptStore, onClose }) {
  const entries = useSyncExternalStore(transcriptStore.subscribe, transcriptStore.getSnapshot, transcriptStore.getSnapshot);
  const [lang, setLang] = useState(detectLang);
  const [tab, setTab] = useState('live');
  const [profiles, setProfiles] = useState([...MODEL_PROFILES]);
  const [customProfiles, setCustomProfiles] = useState([]);
  const [modelId, setModelId] = useState('deepseek-chat');
  const [scratch, setScratch] = useState('');

  // Folder scanner state
  const [dirPath, setDirPath] = useState('');
  const [dirRes, setDirRes] = useState(null);
  const [scanning, setScanning] = useState(false);

  // Custom model form
  const [mId, setMId] = useState('');
  const [mLabel, setMLabel] = useState('');
  const [mCtx, setMCtx] = useState('128000');
  const [mIn, setMIn] = useState('0.5');
  const [mOut, setMOut] = useState('2.0');
  const [notice, setNotice] = useState('');

  const t = I18N[lang] || I18N.en;

  const toggleLang = () => {
    const next = lang === 'zh' ? 'en' : 'zh';
    setLang(next);
    try { localStorage.setItem(LANG_KEY, next); } catch {}
  };

  const loadProfiles = useCallback(async () => {
    try {
      const r = await fetch('/context-budget-api/profiles').then((x) => x.json());
      if (r.ok) {
        setProfiles(r.profiles || [...MODEL_PROFILES]);
        setCustomProfiles(r.customProfiles || []);
      }
    } catch {}
  }, []);

  useEffect(() => { loadProfiles(); }, [loadProfiles]);

  const runDirScan = async (e) => {
    e.preventDefault();
    setDirRes(null);
    setScanning(true);
    setNotice('');
    try {
      const r = await fetch('/context-budget-api/scan-dir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: dirPath.trim() || undefined, modelId }),
      }).then((x) => x.json());
      if (r.ok) setDirRes(r);
      else setNotice(r.error || 'Scan failed');
    } catch (err) {
      setNotice(err.message);
    } finally {
      setScanning(false);
    }
  };

  const saveModel = async (e) => {
    e.preventDefault();
    if (!mId.trim()) return;
    const r = await fetch('/context-budget-api/profiles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: mId.trim(),
        label: mLabel.trim() || mId.trim(),
        contextWindow: Number(mCtx),
        inputPer1M: Number(mIn),
        outputPer1M: Number(mOut),
      }),
    }).then((x) => x.json());
    if (r.ok) {
      setMId('');
      setMLabel('');
      setNotice(`Saved ${r.profile.id}`);
      await loadProfiles();
    } else {
      setNotice(r.error || 'Failed to save profile');
    }
  };

  const deleteModel = async (id) => {
    const r = await fetch(`/context-budget-api/profiles?id=${encodeURIComponent(id)}`, { method: 'DELETE' }).then((x) => x.json());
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
  const seg = (n) => `${Math.round((n / total) * 100)}%`;

  return (
    <div className="cb-panel">
      <div className="cb-head">
        <strong>{t.title}</strong>
        <div className="cb-row">
          <button type="button" onClick={toggleLang}>{lang === 'zh' ? 'EN' : '中文'}</button>
          <select aria-label="Model Profile" value={modelId} onChange={(e) => setModelId(e.target.value)}>
            {profiles.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
          {onClose && <button type="button" onClick={onClose}>×</button>}
        </div>
      </div>

      <div className="cb-tabs">
        <button type="button" aria-pressed={tab === 'live'} onClick={() => setTab('live')}>{t.tabLive}</button>
        <button type="button" aria-pressed={tab === 'dir'} onClick={() => setTab('dir')}>{t.tabDir}</button>
        <button type="button" aria-pressed={tab === 'models'} onClick={() => setTab('models')}>{t.tabModels} ({profiles.length})</button>
      </div>

      {tab === 'live' && (
        <>
          <div className={`cb-meter cb-${analysis.health}`}>
            <div className="cb-row" style={{ justifyContent: 'space-between' }}>
              <span>{t.liveLabel}</span>
              <b>{analysis.totalTokens.toLocaleString()} / {profile.contextWindow.toLocaleString()} ({analysis.utilizationPct}%)</b>
            </div>
            <div className="cb-bar"><i style={{ width: `${analysis.utilizationPct}%` }} /></div>
            <div className="cb-stack-bar" title="User / Assistant / Tools / Reasoning">
              <span className="cb-u" style={{ width: seg(analysis.buckets.user) }} />
              <span className="cb-a" style={{ width: seg(analysis.buckets.assistant) }} />
              <span className="cb-t" style={{ width: seg(analysis.buckets.tool) }} />
              <span className="cb-r" style={{ width: seg(analysis.buckets.reasoning) }} />
            </div>
            <div className="cb-legend">
              <span><i className="cb-dot cb-u" />User {analysis.buckets.user}</span>
              <span><i className="cb-dot cb-a" />Asst {analysis.buckets.assistant}</span>
              <span><i className="cb-dot cb-t" />Tool {analysis.buckets.tool}</span>
              <span><i className="cb-dot cb-r" />Think {analysis.buckets.reasoning}</span>
            </div>
            {spark.line && (
              <div className="cb-spark-wrap">
                <small>{t.sparkTitle} ({analysis.growthCurve.length} steps)</small>
                <svg viewBox="0 0 260 52" className="cb-spark" aria-label="Token growth sparkline">
                  <path d={spark.area} fill="rgba(96,165,250,0.16)" />
                  <path d={spark.line} fill="none" stroke="#60a5fa" strokeWidth="1.8" strokeLinejoin="round" />
                </svg>
              </div>
            )}
            <div className="cb-meta">{t.estCost} <b>${analysis.estimatedCostUsd.toFixed(4)}</b> · {t.remaining} <b>{analysis.remainingTokens.toLocaleString()}</b> tok</div>
            <div className="cb-advice">{analysis.advice}</div>
          </div>

          <div className="cb-scratch">
            <small>{t.scratchTitle}</small>
            <textarea rows={4} value={scratch} onChange={(e) => setScratch(e.target.value)} placeholder={t.scratchPh} />
            <div className="cb-meta">
              <b>~{scratchTokens.toLocaleString()}</b> tokens · {scratch.length.toLocaleString()} chars · Est. input <b>${((scratchTokens / 1_000_000) * profile.inputPer1M).toFixed(5)}</b>
            </div>
          </div>
        </>
      )}

      {tab === 'dir' && (
        <div className="cb-scratch">
          <form className="cb-row" onSubmit={runDirScan} style={{ marginBottom: 8 }}>
            <input className="cb-input" value={dirPath} onChange={(e) => setDirPath(e.target.value)} placeholder={t.dirPh} />
            <button type="submit" className="cb-primary" disabled={scanning}>{scanning ? t.scanning : t.scanBtn}</button>
          </form>
          {dirRes && (
            <div>
              <div className="cb-meta" style={{ marginBottom: 6 }}>
                <b>~{dirRes.totalTokens.toLocaleString()}</b> tokens ({dirRes.pctOfWindow}% ctx · ${dirRes.estInputCostUsd}) · {dirRes.scannedFiles} files ({dirRes.skippedFiles} skipped, {dirRes.errors} errors) {dirRes.stopReason && <b> · partial ({dirRes.stopReason})</b>}
              </div>
              <small>{t.topFiles}</small>
              <div className="cb-file-list">
                {(dirRes.topFiles || []).map((f) => (
                  <div key={f.path} className="cb-file-row">
                    <span className="cb-fpath">{f.path}</span>
                    <b>~{f.tokens.toLocaleString()}</b>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'models' && (
        <div className="cb-scratch">
          <form className="cb-form" onSubmit={saveModel}>
            <small>{t.addProfile}</small>
            <div className="cb-grid2">
              <input className="cb-input" value={mId} onChange={(e) => setMId(e.target.value)} placeholder="model-id" />
              <input className="cb-input" value={mLabel} onChange={(e) => setMLabel(e.target.value)} placeholder="Display Label" />
            </div>
            <div className="cb-grid3">
              <input className="cb-input" value={mCtx} onChange={(e) => setMCtx(e.target.value)} placeholder="Ctx Window" />
              <input className="cb-input" value={mIn} onChange={(e) => setMIn(e.target.value)} placeholder="In $/1M" />
              <input className="cb-input" value={mOut} onChange={(e) => setMOut(e.target.value)} placeholder="Out $/1M" />
            </div>
            <button type="submit" className="cb-primary">{t.saveProfile}</button>
          </form>
          <div className="cb-file-list" style={{ marginTop: 8 }}>
            {profiles.map((p) => (
              <div key={p.id} className="cb-file-row">
                <span>
                  <b>{p.id}</b> <small>{Math.round(p.contextWindow / 1000)}K · ${p.inputPer1M}/${p.outputPer1M}</small>
                </span>
                {p.custom && <button type="button" onClick={() => deleteModel(p.id)}>{t.deleteBtn}</button>}
              </div>
            ))}
          </div>
        </div>
      )}

      {notice && <div className="cb-notice">{notice}</div>}
    </div>
  );
}

function ModalHost({ store, transcriptStore }) {
  const open = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  if (!open) return null;
  return createPortal(
    <div className="cb-mask" onPointerDown={(e) => { if (e.target === e.currentTarget) store.close(); }}>
      <div className="cb-modal"><BudgetPanel transcriptStore={transcriptStore} onClose={store.close} /></div>
    </div>,
    document.body,
  );
}

function ToolbarBtn({ onOpen }) {
  return (
    <button type="button" className="cb-tbtn" title="Context Budget & Token Estimator" aria-label="Context Budget" onClick={onOpen}>
      <GaugeIcon />
    </button>
  );
}

export function apply(ctx) {
  const modal = makeModalStore();
  const transcriptStore = makeTranscriptStore(ctx);
  ctx.effect(() => () => transcriptStore.dispose(), 'context-budget: cleanup');

  ctx.effect(() => {
    const style = document.createElement('style');
    style.dataset.plugin = PLUGIN_ID;
    style.textContent = __CB_CSS__;
    document.head.appendChild(style);
    return () => style.remove();
  }, 'context-budget: styles');

  ctx.effect(() => {
    const tabs = ctx.get('sidebarRightTabs');
    if (!tabs || typeof tabs.register !== 'function') return () => {};
    return tabs.register({
      id: PLUGIN_ID,
      kind: TAB_KIND,
      priority: 'extension',
      title: () => 'Budget',
      guide: [{ id: 'context-budget', order: 19, title: () => 'Context Budget', description: () => 'Live context meter, growth sparkline, folder scanner & custom pricing', icon: GaugeIcon }],
    });
  }, 'context-budget: right tab');

  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    { name: 'sidebar.right.pane.tab', key: PLUGIN_ID },
    () => <BudgetPanel transcriptStore={transcriptStore} />,
  )), 'context-budget: tab body');

  ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register(
    { name: 'shell.overlay', id: 'context-budget-modal', order: 41, inject: () => ({ store: modal, transcriptStore }) },
    ModalHost,
  )), 'context-budget: modal');

  ctx.effect(() => ctx.slots.inject('conversation.input.right', () => ctx.slots.register(
    { name: 'conversation.input.right', id: 'context-budget-trigger', order: 82, inject: () => ({ onOpen: modal.toggle }) },
    ToolbarBtn,
  )), 'context-budget: trigger');
}
