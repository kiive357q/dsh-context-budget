# dsh-context-budget · DeepSeek Harness 上下文预算与目录 Token 扫描台

[English](README.md) · [简体中文](README.zh-CN.md)

为 **DeepSeek Harness (`0.2.2-rc.5+`)** 打造的实时上下文与成本观测面板：提供中英文/代码精准 Token 估算、实时会话堆叠条、每轮 SVG Token 增长曲线、项目目录 Token 扫描器与自定义模型定价管理。

## 核心功能

- **实时上下文仪表盘 + SVG 增长折线图（v0.2.0）**：实时区分 User / Assistant / Tool / Reasoning 占比，绘制每步累计 Token 增长趋势并在触及阈值时提示 `/compact`。
- **工作区目录 Token 预算扫描器（v0.2.0）**：在发给智能体之前一键扫描主机选定范围内的项目目录（DSH_BUDGET_CWD 或进程工作目录，详见 [限制](HANDOFF.md)）（自动跳过 `.git`、`node_modules`、`.venv` 与二进制文件），瞬间给出总 Token、窗口占比、预估费用与 Top 15 最大消耗文件清单。
- **自定义模型单价管理（v0.2.0）**：支持自由新增/覆盖模型上下文窗口与输入/输出单价，持久化保存于本地。
- **中英双语界面 + 零 Token 斜杠命令**：`/budget [模型] <文本>`、`/models-cost`、`/dir-tokens [路径] [模型]`。

## 安装

从 [Releases](https://github.com/kiive357q/dsh-context-budget/releases) 下载 `dsh-context-budget-0.2.0.tgz`：

```bash
dsh plugin --profile desktop add ./dsh-context-budget-0.2.0.tgz
```

## 开源协议

MIT © 2026 kiive357q
