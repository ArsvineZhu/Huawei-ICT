# 明证金融披露审查智能体

明证把年报、附注和监管回复转成可复核的税前利润情景底稿。工作台支持从取数回到原始披露页、比较两个知识日期、审阅口径映射，并保存前后可追溯的结果。Nexent 通过 MCP 调用同一个知识库和金融计算服务。

## 启动工作台

需要 Bun 1.4。装有 Poppler 时，证据抽屉可在页面中直接预览原件物理页。

```sh
bun install --frozen-lockfile
bun scripts/data-fetch.ts
bun run start
```

默认打开 [本地工作台](http://127.0.0.1:4173)，监听端口由 `PORT` 指定。用友网络案例可比较 2024 年 3 月 30 日年报与 7 月 11 日专项说明。健友股份案例可在 2024 年 6 月 22 日回复追溯两处研发资本化金额的差额，亚成微案例可回查 2019 年更正口径与后续说明。

## Nexent 接入

复制 `.env.example` 为 `.env`，设置 MCP 服务令牌、审阅密钥及北向 API Key。按 [Nexent 智能体配置](nexent/README.md)选择模型，注册 MCP，上传三个 Skill，并发布 Agent。官方部署创建 `nexent_network` 后，可运行 `docker compose -f deploy/compose.yml up --build -d`，由两个服务在同一网络内通信。独立运行的工作台支持本地取证、计算与复核。

## 数据与验证

- [公开资料与知识库](data/corpus.json)记录三家公司六份披露、来源、物理页、财务观察和映射提案。首次启动按此建立 SQLite 知识库。`bun scripts/data-fetch.ts` 下载并校验原件，`bun scripts/data-fetch.ts --verify` 校验本地文件。
- `bun scripts/evaluate-finance.ts --write` 重跑公开已知案例和独立手制规则用例，在本地生成 `data/evaluation.json`。公开案例的候选和标签来自人工核对。
- `bun run mcp:verify` 通过官方 SDK 验证工具发现、原文检索、数据范围、完整文本结果与底稿保存。 `bun run check` 检查 TypeScript。
