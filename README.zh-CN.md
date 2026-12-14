# dsh-context-budget · DeepSeek Harness 实时上下文预算、Token 成本与压缩建议插件

[English](README.md) · [简体中文](README.zh-CN.md)

为 **DeepSeek Harness (`0.2.2-rc.5+`)** 提供实时会话上下文占用仪表盘：支持针对中日韩文字与高密度代码加权的 Token 估算、User/Assistant/Tool/Thinking 四色分布条、主流模型参考成本计算、智能 `/compact` 压缩建议，以及零 Token 命令 `/budget` 和 `/models-cost`。

## 安装

从 [Releases](https://github.com/kiive357q/dsh-context-budget/releases) 下载 `.tgz` 后执行：

```bash
dsh plugin --profile desktop add ./dsh-context-budget-0.1.0.tgz
```

## 开源协议

MIT © 2026 kiive357q
