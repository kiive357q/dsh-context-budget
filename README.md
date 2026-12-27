# dsh-context-budget

[English](README.md) · [简体中文](README.zh-CN.md)

**Real-Time Context Window Meter, SVG Growth Sparkline, Workspace Folder Token Scanner & Custom Model Pricing for DeepSeek Harness (`0.2.2-rc.5+`).**

## Features

- **Live Session Context Meter + SVG Token Growth Sparkline (`v0.2.0`)**: Tracks User / Assistant / Tool / Reasoning token shares in real time, plots cumulative per-event growth, and recommends `/compact` before hitting truncation thresholds.
- **Workspace Folder Token Scanner (`v0.2.0`)**: Scan a folder within the host-selected workspace (DSH_BUDGET_CWD or process cwd, see [limits](HANDOFF.md)) via the Folder Scan tab, `POST /context-budget-api/scan-dir`, or `/dir-tokens [path] [modelId]` (automatically ignores `.git`, `node_modules`, `.venv`, and binary files) to preview total token weight and Top 15 heaviest files before sending them to an agent.
- **Custom Model Pricing Editor (`v0.2.0`)**: Add or override model context windows and per-1M token pricing persisted locally under `$DSH_HOME/customizations/context-budget/profiles.json`.
- **CJK + Code-Aware Estimator & Scratchpad Counter**: Distinguishes CJK ideographs, code syntax symbols, and English prose far more accurately than `chars / 4`.
- **Bilingual EN / 简体中文 UI** + Zero-Token Slash Commands: `/budget [modelId] <text>`, `/models-cost`, `/dir-tokens [dirPath] [modelId]`.

## Install

Download `dsh-context-budget-0.2.0.tgz` from [Releases](https://github.com/kiive357q/dsh-context-budget/releases):

```bash
dsh plugin --profile desktop add ./dsh-context-budget-0.2.0.tgz
```

## License

MIT © 2026 kiive357q
