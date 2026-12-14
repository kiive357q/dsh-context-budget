# dsh-context-budget

[English](README.md) · [简体中文](README.zh-CN.md)

**Real-Time Context Window Meter, CJK/Code-Aware Token & Cost Estimator, and Compaction Advisor for DeepSeek Harness (`0.2.2-rc.5+`).**

## Features

- **Live Session Context Meter**: Subscribes incrementally to the active DSH session and visualizes utilization across **User / Assistant / Tool Outputs / Reasoning** buckets.
- **CJK + Code Weighted Estimator**: Avoids naive `chars / 4` under-counting on Chinese/Japanese/Korean text and dense source code.
- **Compaction Advisor**: Highlights caution (`>=60%`), critical (`>=80%`), and tool-output bloat (`>55%`) so you know exactly when to run `/compact`.
- **Multi-Model Reference Pricing**: DeepSeek Chat/Reasoner, Claude Sonnet/Opus, GPT-4o/Codex, Gemini Pro, and Local Free NPU/GPU.
- **Scratchpad Counter & Zero-Token Slash Commands**: `/budget [modelId] <text>` and `/models-cost`.

## Install

Download `dsh-context-budget-0.1.0.tgz` from [Releases](https://github.com/kiive357q/dsh-context-budget/releases):

```bash
dsh plugin --profile desktop add ./dsh-context-budget-0.1.0.tgz
```

## License

MIT © 2026 kiive357q
