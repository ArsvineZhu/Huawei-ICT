# Nexent 智能体配置

[项目配置表](agent-setup.json)列出模型能力、知识库、工具、Skill 和北向元数据。主 Agent 指令保存在 [agent-prompt.md](agent-prompt.md)。

## 连接平台

使用官方 Nexent v2.8.5 部署，源码固定于 [628b53d6](https://github.com/ModelEngine-Group/nexent/tree/628b53d66c875094eb6fa1ed3b2dff6590bad9e5)。工作台通过容器网络或目标 Nexent 可达的地址提供远程 MCP。使用本仓库 Compose 时填写 `http://mingzheng:4173/mcp`。在 MCP 仓库注册名为 `Mingzheng` 的连接，授权值填完整的 `Bearer <MCP_TOKEN>`，然后扫描工具。平台会把授权值原样发到 Authorization 请求头。

1. 在模型管理中连接对话模型并绑定主 Agent。当前发布的模型为 Ollama 的 `qwen3:4b-instruct-2507-q4_K_M`，平台嵌入角色使用 `qwen3-embedding:0.6b`。项目测试的模型请求超时为 180 秒。使用本地 Ollama 时将 `OLLAMA_CONTEXT_LENGTH` 设为至少 16384，以容纳平台提示及工具结果。容器可通过 `http://host.docker.internal:11434/v1` 访问宿主机模型。外部知识库查询由领域 MCP 执行。
2. 在项目根目录运行 `bun run skills:pack`，将 `submission/skills/` 生成的三份 ZIP 上传至 Skill 仓库。在主 Agent 的 Skills 页签绑定三份技能。
3. 建立普通 Agent `finance_disclosure_review`，粘贴主指令，选择 `Mingzheng` 的十项工具，启用会话元数据。保存并普通发布。工作台中的 `NEXENT_AGENT_NAME` 须和已发布名称一致。
4. 使用 Agent 所在租户的活动成员账号，在个人信息中创建北向 API Key，将其写入本地 `.env`。同网络 Compose 使用 `http://nexent-northbound:5013/nb/v1`，宿主机直连默认使用 `http://127.0.0.1:5013/nb/v1`。

平台知识库采用外部方式接入。角色、证据页、图谱和版本在工作台数据库登记，Agent 通过 MCP 读取。首次启动从 `data/corpus.json` 建库。平台工具测试可先完成连接和发现。真实领域调用从工作台发起，北向元数据分配当前案例的运行句柄。

## 工具调用关系

| 工具 | 能力 |
| --- | --- |
| `evidence_search`、`evidence_get` | 按范围检索证据，读取指定证据的引文和物理页 |
| `fact_submit` | 登记候选观察，已知值须附数值证据及原文 |
| `finance_review`、`finance_recompute` | 取公式分量、基线和缺项，按同一基线保存底稿 |
| `revision_preview`、`knowledge_impact` | 列出当前与历史日期的变化，查找受影响证据和已存底稿 |
| `ontology_propose`、`ontology_assess`、`review_request` | 登记映射、评估支持条件并交给工作台人审 |

工具成功结果同时提供首个完整 JSON 文本块和结构化对象。出现 `TOOL_RESULT_LIMIT` 时，减少检索命中或分次查证。 `STALE_BASIS` 时重新运行 `finance_review`。人审决定写入后可用原会话发送跟进问答。工作台保存最终答复、工具名与任务状态。

## 平台复演与导出

在工作台选择用友网络 2023 年及 2024 年 7 月 11 日，发问「为什么四个项目的累计摊销无法填入全量当期摊销？请给出证据原页和底稿编号。」再请求比较 2024 年 3 月 30 日与 7 月 11 日。对于健友股份，询问两个资本化金额的差额及适用口径，随后对宽口径映射提出人工复核。

从 Nexent 界面导出含技能的 Agent ZIP。运行 `bun run agent:collect /path/to/agent.zip`，把原 ZIP 与其中的 Agent JSON 保存到本地 `submission/nexent-agent`。迁移时在目标租户先注册并扫描同名 `Mingzheng` MCP，再导入 ZIP。检查模型、十项工具、三个 Skill 及会话元数据后发布当前草稿。

官方参考见[Nexent 北向 API](https://github.com/ModelEngine-Group/nexent/blob/628b53d66c875094eb6fa1ed3b2dff6590bad9e5/doc/docs/zh/integration/integration-out/northbound-api.md)、[MCP 接入](https://github.com/ModelEngine-Group/nexent/blob/628b53d66c875094eb6fa1ed3b2dff6590bad9e5/doc/docs/zh/integration/integration-in/mcp.md)和[Agent 导出与导入](https://github.com/ModelEngine-Group/nexent/blob/628b53d66c875094eb6fa1ed3b2dff6590bad9e5/doc/docs/zh/integration/integration-out/agents-export.md)。
