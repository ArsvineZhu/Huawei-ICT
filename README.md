# 明证金融披露审查智能体

明证把年报、附注和监管回复转成可复核的税前利润情景底稿。工作台支持从取数回到原始披露页、比较两个知识日期、审阅口径映射，并保存前后可追溯的结果。Nexent 通过 MCP 调用同一个知识库和金融计算服务。

## 运行组件

| 组件 | 职责 | 固定提交 |
| --- | --- | --- |
| Themelios | 管理应用运行、原件与底稿存储、嵌入模型和 MCP 传输 | `dfc4e484ef025587e10d544ed583b97f9aded704` |
| Nous | 登记来源、证据和采信记录，按知识日期检索并复核 | `1539cedcbab8a989178e125c69e6e547357f576a` |
| Nexus | 构建来源关系模型、观测检索方向并用 River 排序 | `969c3b517143bb35581041a9a18c19b56b9c91c0` |

项目补丁随仓库保存。准备脚本检出固定提交，应用补丁并在 `.layers/packages/` 生成本地依赖包。 [组件准备脚本](scripts/bootstrap-layers.sh)

## 启动工作台

本地运行需要 Git、Bun 1.4.4、Rust 1.100.0 和 Poppler。Poppler 用于确认原件页数、提取金额和预览证据页。

```sh
bun run layers:prepare
bun install --frozen-lockfile
bun scripts/data-fetch.ts
```

在第一个终端启动 Nexus。

```sh
bun run nexus:start
```

在第二个终端启动工作台。

```sh
bun run start
```

默认在 `127.0.0.1:4173` 打开工作台，端口由 `PORT` 指定。Nexus 默认在 `127.0.0.1:7341` 监听，通过 `NEXUS_URL` 配置连接。 [本地工作台](http://127.0.0.1:4173)

混合检索通过 Themelios 调用 OpenAI 兼容嵌入接口。将 `.env.example` 复制为 `.env`，用 `THEMELIOS_EMBEDDING_BASE_URL`、`THEMELIOS_EMBEDDING_MODEL` 和 `THEMELIOS_EMBEDDING_DIMENSIONS` 配置地址、模型和实际输出维数。默认配置对应本机 Ollama 上的 `qwen3-embedding:0.6b` 和 1024 维向量。服务需鉴权时填写 `THEMELIOS_EMBEDDING_API_KEY`。嵌入服务或 Nexus 暂不可用时，工作台显示当前使用的词项检索和原因。 [.env.example](.env.example)

用友网络可比较 2024 年 3 月 30 日年报与 7 月 11 日专项说明。健友股份可在 2024 年 6 月 22 日回复追溯两处研发资本化金额的差额，亚成微可回查 2019 年更正口径与后续说明。

「导入年报」接受带可读文本层的完整年度人民币年报 PDF。工作台核对封面的披露主体和年度、报表期间与币种，并按合并利润表的本年列提取利润总额 `P`。半年报、口径不符或金额格无法唯一定位时，工作台说明原因并停止登记。导入结果保留原件、物理页、金额格和表头引文，其他公式项按已采信证据显示金额或缺项。

## Nexent 接入

在 `.env` 设置 `MCP_TOKEN`、`REVIEWER_SECRET` 和 `NEXENT_API_KEY`。在 Nexent 注册 MCP、选择对话模型、绑定三个 Skill 并发布 Agent。成功调用的首个文本块与 `structuredContent` 均包含 `{ result: { traceId, data } }`。 [Nexent 智能体配置](nexent/README.md)

完成组件准备并下载样本原件后，可用 Docker Compose 启动工作台和 Nexus。Nexent 部署须已创建 `nexent_network`。Compose 让工作台在内部网络通过 `http://nexus:7341` 访问 Nexus，嵌入服务地址须能从工作台容器访问。模型运行在 Docker Desktop 宿主机时，可填写 `http://host.docker.internal:11434/v1`。

```sh
docker compose -f deploy/compose.yml up --build -d
```

## 数据与验证

- 三家公司六份披露的来源、物理页、财务观察和映射提案随样本提供。首次启动将原件和证据登记到 Themelios 与 Nous。`bun scripts/data-fetch.ts --verify` 校验本地原件。 [公开披露与证据](data/corpus.json)
- 用友专项说明第 10 页的嵌入图、相邻 BIP 收入文字与第 14 页摊销表均可从证据网络打开。RapidOCR 在嵌入图中输出 55 个文本框，读出 `750.4`、`2027` 和单位 `$B`。原件核读将三者登记为 2027 年市场支出预测 750.4 十亿美元。2023 年用友 BIP 收入 31.2 亿元来自同页正文。 [原页区域](data/reviewed-figure-evidence.json) · [OCR 原始输出](data/recognized-figure-evidence.json)

安装 Poppler 后，可在 Python 3.12 环境重跑嵌入图识别。程序调用单线程 ONNX Runtime CPU，保留图像像素四边形和映射到原 PDF 物理页的坐标。

```sh
python -m pip install rapidocr-onnxruntime==1.4.4 onnxruntime==1.32.0
python scripts/recognize-figure.py data/pdfs/yonyou-inquiry.pdf 10 --output data/recognized-figure-evidence.json
```
- 证据网络和映射提案附上有日期的会计条款摘要及官方链接。可查看内部研发资本化、无形资产摊销和非经常性政府补助各自的判断依据。 [条款登记](data/reference-standards.json)
- 保存底稿时同时记录知识日期、提交切点、原件页和解析定位。在「已保存底稿」中选择「按保存版本复算」，可用同一批证据重算。
- `bun scripts/evaluate-finance.ts --write` 重跑公开已知案例和独立手制规则用例，在本地生成 `data/evaluation.json`。公开案例的候选和标签来自人工核对。
- `bun run mcp:verify` 通过官方 MCP 客户端验证工具发现、原文检索、数据范围、完整文本结果与底稿保存。`bun run check` 检查 TypeScript。
