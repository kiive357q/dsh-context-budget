# Changelog

## v0.2.0 (2026-12-14)
- **Workspace Folder Token Scanner (`POST /context-budget-api/scan-dir` + `/dir-tokens`)**: Recursively scans a project folder (auto-skipping `.git`, `node_modules`, `.venv`, and binary files) to estimate total tokens, context percentage, cost, and the Top 15 largest token-consuming files.
- **Per-Event SVG Growth Sparkline**: Zero-dependency SVG cumulative token growth chart inside the Live Session tab.
- **Custom Model Pricing CRUD (`POST/DELETE /context-budget-api/profiles`)**: Add or override model context windows and input/output $/1M pricing persisted under `$DSH_HOME/customizations/context-budget/profiles.json`.
- **Bilingual EN / 简体中文 Console**.

## v0.1.0 (2026-12-14)
- Initial release of `dsh-context-budget` for DeepSeek Harness `0.2.2-rc.5+`.
- CJK/code-aware token estimator, live session stacked context meter, scratchpad counter, `/budget`, and `/models-cost`.
