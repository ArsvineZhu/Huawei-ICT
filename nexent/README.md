# Nexent 智能体配置

项目配置表列出模型能力、知识库、工具、Skill 和北向元数据。 [配置表](agent-setup.json) · [主 Agent 指令](agent-prompt.md)

## 连接平台

使用官方 Nexent v2.8.5 部署。先按项目说明启动工作台和 Nexus，并配置工作台的嵌入服务。使用本仓库 Compose 时，MCP 地址填写 `http://mingzheng:4173/mcp`。在 MCP 仓库注册名为 `Mingzheng` 的连接，授权值填完整的 `Bearer <MCP_TOKEN>`，然后扫描工具。平台会把授权值原样发到 Authorization 请求头。 [Nexent 固定提交](https://github.com/ModelEngine-Group/nexent/tree/628b53d66c875094eb6fa1ed3b2dff6590bad9e5) · [工作台启动说明](../README.md#启动工作台)

1. 在模型管理中连接支持工具调用的对话模型并绑定主 Agent。配置表使用 `qwen3:4b-instruct-2507-q4_K_M` 作为 Ollama 对话模型示例，给出的模型超时为 180 秒。使用该配置时可将 `OLLAMA_CONTEXT_LENGTH` 设为至少 16384，以容纳平台提示和工具结果。Docker Desktop 容器可通过 `http://host.docker.internal:11434/v1` 访问宿主机模型。领域检索的嵌入调用由工作台的 Themelios `THEMELIOS_EMBEDDING_*` 配置决定。
2. 在项目根目录运行 `bun run skills:pack`，将 `submission/skills/` 生成的三份 ZIP 上传至 Skill 仓库。在主 Agent 的 Skills 页签绑定三份技能。
3. 建立普通 Agent `finance_disclosure_review`，粘贴主指令，选择 `Mingzheng` 的十项工具，启用会话元数据。将最大步数设为 4，保存并普通发布。工作台中的 `NEXENT_AGENT_NAME` 须和已发布名称一致。
4. 使用 Agent 所在租户的活动成员账号，在个人信息中创建北向 API Key，将其写入本地 `.env`。同网络 Compose 使用 `http://nexent-northbound:5013/nb/v1`，宿主机直连默认使用 `http://127.0.0.1:5013/nb/v1`。

Agent 通过 MCP 访问明证的 Nous 知识库。首次启动将样本披露原件登记到 Themelios，并在 Nous 关联证据页、图谱和采信记录。平台工具扫描只需要建立连接。直接在 Nexent 的「开始问答」选中已发布 Agent，输入公司简称、报告年度和知识截止日，即可检索与核对原页。通过工作台执行需要写入的操作时，北向会话传入当前案例的运行句柄 `runContextId`。`WORKBENCH_PUBLIC_URL` 使用浏览器能够访问的工作台地址，用于打开回读原页。

## 工具调用关系

| 工具 | 能力 |
| --- | --- |
| `evidence_search`、`evidence_get` | 按范围检索证据，读取指定证据的引文和物理页 |
| `fact_submit` | 登记候选观察，已知值须提供匹配的计量口径、数值证据和原文 |
| `finance_review`、`finance_recompute` | 取公式分量、基线和缺项，按同一基线保存底稿 |
| `revision_preview`、`knowledge_impact` | 列出当前与历史日期的变化，查找受影响证据和已存底稿 |
| `ontology_propose`、`ontology_assess`、`review_request` | 登记映射、评估支持条件并交给工作台人审 |

Themelios MCP 在成功响应的首个完整 JSON 文本块和 `structuredContent` 中返回同一个 `{ result: { traceId, data } }`。从 `result.data` 读取业务结果，`result.traceId` 对应当前运行。出现 `TOOL_RESULT_LIMIT` 时，减少检索命中或分次查证。遇到 `STALE_BASIS` 时重新运行 `finance_review`。人审决定写入后可用原会话发送跟进问答。工作台保存最终答复、工具名与任务状态。

## 平台复演与导出

### 从年报查询利润总额

1. 下载科大讯飞 2023 年年度报告全文（306 页）。首次复演时，在工作台选择「导入年报」，上传 PDF，填写公司简称「科大讯飞」、证券代码 `002230`、报告年度 `2023`、披露名称「科大讯飞 2023 年年度报告」和披露日期 `2024-04-23`，将下载地址填入「原件公开链接」。 [年报原件](https://static.cninfo.com.cn/finalpage/2024-04-23/1219744478.PDF)
2. 在 Nexent 的「开始问答」选择已发布的 `finance_disclosure_review`，或在工作台选择科大讯飞 2023 年案例 `002230-2023`，将「知识截止日」设为 `2024-04-23`。
3. 发送「请用财务复核 Skill 查科大讯飞 2023 年年报，知识截止日为 2024 年 4 月 23 日。合并利润表的本期利润总额是多少？请给出披露名称和 PDF 物理页码。」
4. 核对预期结果。`P` 为 **419,771,002.71 元**，取自 PDF 物理第 132 页（纸面第 131 页）的合并利润表 2023 年度「利润总额」一行。 [原件对应页](https://static.cninfo.com.cn/finalpage/2024-04-23/1219744478.PDF#page=132)

在工作台选择用友网络 2023 年及 2024 年 7 月 11 日，发问「为什么四个项目的累计摊销无法填入全量当期摊销？请给出证据原页和底稿编号。」再请求比较 2024 年 3 月 30 日与 7 月 11 日。对于健友股份，询问两个资本化金额的差额及适用口径，随后对宽口径映射提出人工复核。

从 Nexent 界面导出含技能的 Agent ZIP。运行 `bun run agent:collect /path/to/agent.zip`，把原 ZIP 与其中的 Agent JSON 保存到本地 `submission/nexent-agent`。迁移时在目标租户先注册并扫描同名 `Mingzheng` MCP，再导入 ZIP。检查模型、十项工具、三个 Skill 及会话元数据后发布当前草稿。

官方操作说明分别覆盖北向 API、MCP 注册和 Agent 迁移。 [北向 API](https://github.com/ModelEngine-Group/nexent/blob/628b53d66c875094eb6fa1ed3b2dff6590bad9e5/doc/docs/zh/integration/integration-out/northbound-api.md) · [MCP 接入](https://github.com/ModelEngine-Group/nexent/blob/628b53d66c875094eb6fa1ed3b2dff6590bad9e5/doc/docs/zh/integration/integration-in/mcp.md) · [Agent 导出与导入](https://github.com/ModelEngine-Group/nexent/blob/628b53d66c875094eb6fa1ed3b2dff6590bad9e5/doc/docs/zh/integration/integration-out/agents-export.md)
