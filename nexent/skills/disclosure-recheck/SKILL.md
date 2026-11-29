---
name: disclosure-recheck
description: 比较年报与后续回复或更正，定位新增证据、受影响金额和待复核底稿。
tags:
  - revision
  - finance
---

# 新披露复核

从 metadata 读取 runContextId 和 asOf。先让用户提供早于当前知识日期的比较日期，按其范围调用 revision_preview。对照新增披露及变化分项，依据 evidence_get 核实跨文档术语和金额。用 knowledge_impact 查询相关历史底稿。

新增材料补充口径但保留缺项时，解释缺口。命中待复核映射时先检查 ontology_assess，必要时调用 review_request 暂停本轮。工作台完成决定后，新一轮以同会话提交决定文本。如果要求保存更新后的底稿，先以 finance_review 取得当前 basis，再调用 finance_recompute 并传可核验的 supersedesResultId。回答列出两个知识日期、原有和新增证据、继续待查的缺项。
