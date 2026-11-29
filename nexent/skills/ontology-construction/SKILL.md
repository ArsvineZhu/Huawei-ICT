---
name: ontology-construction
description: 对披露术语提出有证据约束的本体映射，评估错误归并与下游影响，交给审阅者决定。
tags:
  - ontology
  - evidence
---

# 术语映射复核

从 metadata 读取 runContextId。检索同案中术语出现的披露页、支持样本和近似反例。逐页读取决定口径的证据。对于「研发资本化」「合作研发确认为无形资产」「累计摊销」「本期摊销」，逐项检查主体、期间、度量及报表范围。

用 ontology_propose 提交 term、concept、rationale、evidenceIds，以及可找到的 counterEvidenceIds。再用 ontology_assess 检查正式采用条件，用 knowledge_impact 读出影响指标和底稿编号。说明仍需补充的事实与可解释的影响。如果用户请求人工复核，调用 review_request 传入实际 proposalId，并结束本轮。正式决定从工作台读取。
