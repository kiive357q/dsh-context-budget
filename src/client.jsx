import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { MODEL_PROFILES, analyzeTranscript, estimateTokens, findProfile } from './estimator.mjs';

const PLUGIN_ID = 'dsh-context-budget';
const TAB_KIND = 'context-budget';
export const inject = ['slots', 'sessions'];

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
  const [modelId, setModelId] = useState('deepseek-chat');
  const [scratch, setScratch] = useState('');

  const analysis = analyzeTranscript(entries, modelId);
  const scratchTokens = estimateTokens(scratch);
  const profile = findProfile(modelId);
  const total = Math.max(1, analysis.totalTokens);
  const seg = (n) => `${Math.round((n / total) * 100)}%`;

  return (
    <div className="cb-panel">
      <div className="cb-head">
        <strong>Context Budget</strong>
        <div className="cb-row">
          <select aria-label="Model Profile" value={modelId} onChange={(e) => setModelId(e.target.value)}>
            {MODEL_PROFILES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
          {onClose && <button type="button" onClick={onClose}>×</button>}
        </div>
      </div>

      <div className={`cb-meter cb-${analysis.health}`}>
        <div className="cb-row" style={{ justifyContent: 'space-between' }}>
          <span>Live Session Context</span>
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
        <div className="cb-meta">Est. session cost: <b>${analysis.estimatedCostUsd.toFixed(4)}</b> · Remaining: <b>{analysis.remainingTokens.toLocaleString()}</b> tok</div>
        <div className="cb-advice">{analysis.advice}</div>
      </div>

      <div className="cb-scratch">
        <small>Scratchpad Token & Cost Counter (CJK + Code aware)</small>
        <textarea rows={4} value={scratch} onChange={(e) => setScratch(e.target.value)} placeholder="Paste prompt, code, or document to estimate tokens before sending..." />
        <div className="cb-meta">
          <b>~{scratchTokens.toLocaleString()}</b> tokens · {scratch.length.toLocaleString()} chars · Est. input <b>${((scratchTokens / 1_000_000) * profile.inputPer1M).toFixed(5)}</b>
        </div>
      </div>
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
      guide: [{ id: 'context-budget', order: 19, title: () => 'Context Budget', description: () => 'Live context meter, CJK/code token breakdown & cost estimator', icon: GaugeIcon }],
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
