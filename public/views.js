import {
  amount, displayDate, displayPeriod, documentKinds, empty, escape, evidenceButton, evidenceLinks,
  externalLink, formatMoney, formulaMarkup, formulaMetrics, icon, itemName, resultValue, safeUrl, statusTag,
} from './ui.js';

export const navigation = {
  overview: { label: '审查底稿', short: '底稿', icon: 'grid' },
  compare: { label: '披露对照', short: '对照', icon: 'compare' },
  graph: { label: '证据网络', short: '网络', icon: 'network' },
  reviews: { label: '复核队列', short: '复核', icon: 'review' },
  agent: { label: 'Nexent Agent', short: 'Agent', icon: 'spark' },
};

export function navLink(view, active, count) {
  const page = navigation[view];
  return `<a class="nav-link" href="#${view}" data-view="${view}" aria-label="${page.label}" ${active === view ? 'aria-current="page"' : ''}>
    ${icon(page.icon)}<span class="nav-word desktop-word">${page.label}</span><span class="nav-word mobile-word">${page.short}</span>
    ${count ? `<span class="nav-count">${count}</span>` : ''}
  </a>`;
}

export function connection(nexent) {
  const configured = Boolean(nexent?.configured);
  return `<div class="sidebar-rule"></div>
    <a class="connection" href="#agent" data-view="agent">
      <span class="connection-icon">${icon('spark')}</span>
      <span class="connection-text"><strong>Nexent</strong><small>${configured ? '已配置连接' : '连接待配置'}</small></span>
      <span class="dot${configured ? ' is-on' : ''}"></span>
    </a>`;
}

export function toolbar(view, data, canImport) {
  return `<div class="crumbs"><span>金融审查</span>${icon('right')}<strong>${navigation[view].label}</strong></div>
    <div class="top-actions">
      ${data ? `<button class="icon-button" type="button" data-action="search" aria-label="搜索证据" title="搜索证据">${icon('search')}</button>` : ''}
      ${canImport ? `<button class="button" type="button" data-action="import">${icon('import')}导入年报</button>` : ''}
      ${data && view === 'overview' ? `<button class="button primary" type="button" data-action="save">${icon('save')}保存底稿</button>` : ''}
    </div>`;
}

export function pageHeading(data, view) {
  const info = data.case;
  const overview = view === 'overview';
  const title = overview ? '税前利润审查' : navigation[view].label;
  return `<div class="page-head">
    <div>
      <p class="page-kicker">${icon('building')}${escape(info.company)} <span class="ticker">${escape(info.ticker)}</span></p>
      <h1>${title}</h1>
      <p class="page-sub">${escape(displayPeriod(info.period))} <span aria-hidden="true">·</span> ${escape(info.scope)}</p>
    </div>
    ${overview ? `<div class="page-head-actions"><a class="button" href="#compare" data-view="compare">${icon('compare')}对照披露时点</a><a class="button primary" href="#agent" data-view="agent">${icon('spark')}启动 Agent</a></div>` : ''}
  </div>`;
}

function option(value, label, selected) {
  return `<option value="${escape(value)}"${value === selected ? ' selected' : ''}>${escape(label)}</option>`;
}

export function caseControls(data, allCases) {
  const active = data.case;
  const companies = new Map(allCases.map(info => [info.ticker, info.company]));
  const casesForTicker = allCases.filter(info => info.ticker === active.ticker);
  return `<div class="case-controls">
    <label class="field company"><span>公司</span><select id="company-select">${[...companies].map(([ticker, name]) => option(ticker, `${name} ${ticker}`, active.ticker)).join('')}</select></label>
    <label class="field"><span>报告期</span><select id="period-select">${casesForTicker.map(info => option(info.id, displayPeriod(info.period), active.id)).join('')}</select></label>
    <label class="field date"><span>知识截止日</span><input id="as-of" type="date" value="${escape(displayDate(data.asOf))}" required></label>
    <div class="control-scope">${icon('layers')}${escape(active.scope)} <span aria-hidden="true">·</span> 人民币</div>
  </div>`;
}

function heroChart(result, summary) {
  const source = result.items.find(item => item.metric === 'P' && item.status === 'known');
  const points = [
    { name: '披露利润总额', value: source?.value },
    { name: summary.full ? '调整后利润' : '已知部分', value: summary.value },
  ].filter(point => point.value != null);
  if (!points.length) return '';
  const numbers = points.map(point => Number(point.value));
  if (numbers.some(number => !Number.isFinite(number))) return '';
  const min = Math.min(0, ...numbers);
  const max = Math.max(0, ...numbers);
  const span = max - min || 1;
  return `<div class="hero-chart">${points.map((point, index) => {
    const value = numbers[index];
    const left = (Math.min(0, value) - min) / span * 100;
    const width = Math.abs(value) / span * 100;
    const formatted = formatMoney(point.value, '元', true);
    return `<div class="chart-line"><div class="chart-copy"><span>${point.name}</span><strong class="numeral">${escape(formatted.number)} <span>${escape(formatted.unit)}</span></strong></div>
      <span class="chart-track" aria-hidden="true"><span style="left:${left}%; width:${width}%"></span></span></div>`;
  }).join('')}</div>`;
}

function hero(result) {
  const summary = resultValue(result);
  const formatted = formatMoney(summary.value, '元', true);
  const missing = result.missing?.map(item => itemName(item.metric)) ?? [];
  let caption = '已取得全部必要金额';
  if (!summary.full) caption = missing.length ? `待核验 ${missing.join('、')}` : '等待已采用金额';
  return `<section class="card hero${summary.value == null ? ' metric-missing' : ''}" aria-label="税前利润情景摘要">
    <div class="hero-main">
      <div class="hero-label">${summary.label}<span class="summary-tag">${summary.full ? '完整结果' : '待补证'}</span></div>
      <div class="hero-amount"><span class="numeral">${escape(formatted.number)}</span>${formatted.unit ? `<span class="unit">${escape(formatted.unit)}</span>` : ''}</div>
      <p class="hero-caption">${escape(caption)}</p>
    <div class="hero-formula">${formulaMarkup}</div>
    </div>
    ${heroChart(result, summary)}
  </section>`;
}

function metricTable(items) {
  return `<div class="table-wrap"><table class="metric-table">
    <thead><tr><th scope="col">分项</th><th scope="col">采用金额</th><th scope="col">状态</th><th scope="col">来源</th></tr></thead>
    <tbody>${items.map(item => `<tr>
      <td><div class="metric-title"><code class="metric-key">${escape(item.metric)}</code><span>${escape(itemName(item.metric))}</span></div>
        ${item.reason ? `<p class="metric-reason">${escape(item.reason)}</p>` : ''}
      </td>
      <td>${amount(item.status === 'known' ? item.value : undefined, item.unit)}</td>
      <td>${statusTag(item.status)}</td>
      <td>${item.evidenceIds?.length ? `<button class="text-button" type="button" data-action="item-evidence" data-metric="${escape(item.metric)}">${icon('file')}${item.evidenceIds.length} 处${icon('right')}</button>` : '<span class="muted">待来源</span>'}</td>
    </tr>`).join('')}</tbody>
  </table></div>`;
}

function sources(data) {
  const documents = [...data.documents].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  return `<section class="card">
    <div class="card-header"><div><h2>${icon('clock')}披露时间线</h2><p>截止日内纳入的披露</p></div></div>
    ${documents.length ? `<ol class="timeline">${documents.map(doc => {
      const url = safeUrl(doc.url);
      const title = url ? `<a href="${url}" class="timeline-title" target="_blank" rel="noopener noreferrer">${escape(doc.title)} ${icon('upRight')}</a>` : `<span class="timeline-title">${escape(doc.title)}</span>`;
      return `<li><span class="time-dot" aria-hidden="true"></span><div class="timeline-main">
        <div class="timeline-date"><time datetime="${escape(displayDate(doc.publishedAt))}">${escape(displayDate(doc.publishedAt))}</time>
          <span class="tag ${doc.supersedes || doc.supplements ? 'red' : ''}">${escape(documentKinds[doc.kind] ?? '公开披露')}</span></div>
        ${title}
      </div></li>`;
    }).join('')}</ol>` : empty('该截止日尚无披露。')}
    <div class="timeline-footer"><a class="text-button" href="#compare" data-view="compare">查看披露对照${icon('arrow')}</a></div>
  </section>`;
}

function context(data) {
  return `<section class="card context-card">
    <div class="card-header"><h2>${icon('info')}案例关注点</h2></div>
    <p class="context-text">${escape(data.case.description)}</p>
  </section>`;
}

export function overview(data) {
  const result = data.result;
  const items = formulaMetrics.map(metric => result.items.find(item => item.metric === metric) ?? { metric, status: 'missing' });
  const optionalItems = result.items.filter(item => !formulaMetrics.includes(item.metric) && (item.status === 'known' || item.evidenceIds.length));
  const changes = [
    ['补助', result.contributions?.subsidy],
    ['研发资本化', result.contributions?.capitalization],
    ['摊销', result.contributions?.amortization],
  ].filter(([, value]) => value != null);
  return `<div class="content-grid">
    <div class="content-stack">
      ${hero(result)}
      <section class="card">
        <div class="card-header"><div><h2>利润调整明细</h2><p>采用口径与披露证据</p></div><button type="button" class="text-button" data-action="saved-results">已保存底稿${icon('right')}</button></div>
        ${metricTable(items)}
        ${changes.length ? `<div class="footnote contribution-list">${changes.map(([label, value]) => `<span>${label} ${amount(value, '元', true)}</span>`).join('')}</div>` : ''}
        ${optionalItems.length ? `<details class="optional-metrics"><summary>其他披露分项</summary>${metricTable(optionalItems)}</details>` : ''}
      </section>
    </div>
    <aside class="rail" aria-label="披露与案例信息">${sources(data)}${data.case.description ? context(data) : ''}</aside>
  </div>`;
}

export function compareFrame(data, range) {
  const before = range.before || data.priorAsOf || data.asOf;
  const after = range.after || data.asOf;
  return `<div class="content-stack">
    <section class="card detail-card">
      <form id="compare-form" class="form-grid">
        <label class="field"><span>基线截止日</span><input type="date" name="before" value="${escape(displayDate(before))}" required></label>
        <label class="field"><span>复核截止日</span><input type="date" name="after" value="${escape(displayDate(after))}" required></label>
        <button class="button primary" type="submit">${icon('compare')}比较</button>
      </form>
    </section>
    <div id="comparison-output" aria-live="polite"></div>
  </div>`;
}

function comparisonScore(result, fallbackDate, title) {
  const summary = resultValue(result);
  return `<div class="score">
    <span class="score-date">${title} · ${escape(displayDate(result.asOf ?? fallbackDate))}</span>
    ${amount(summary.value, '元', true)}
    <p>${summary.label}${summary.full ? '' : ' · 待补证'}</p>
  </div>`;
}

function compareCell(item) {
  if (!item) return '<span class="muted">无记录</span>';
  return `<div class="comparison-amount">${amount(item.status === 'known' ? item.value : undefined, item.unit)}${statusTag(item.status)}</div>
    ${item.evidenceIds?.length ? `<div class="evidence-links">${evidenceLinks(item.evidenceIds)}</div>` : ''}`;
}

export function comparison(data, range) {
  const before = data.before.result ?? data.before;
  const after = data.after.result ?? data.after;
  const changedKeys = data.changes?.map(change => change.metric) ?? [];
  const metricKeys = [...new Set([...changedKeys, ...formulaMetrics, ...before.items.map(item => item.metric), ...after.items.map(item => item.metric)])];
  const revisedDocuments = data.impact?.documents ?? [];
  const impacts = data.impact?.sources ?? [];
  return `<div class="comparison-scores">
    ${comparisonScore(before, range.before, '基线')}
    ${comparisonScore(after, range.after, '复核')}
  </div>
  <section class="card">
    <div class="card-header"><div><h2>分项差异</h2><p>按报告口径列示影响与披露依据</p></div></div>
    <div class="table-wrap"><table class="metric-table comparison-table"><thead><tr><th scope="col">分项</th><th scope="col">基线</th><th scope="col">复核</th><th scope="col">变化</th></tr></thead>
      <tbody>${metricKeys.map(metric => {
        const left = before.items.find(item => item.metric === metric);
        const right = after.items.find(item => item.metric === metric);
        const stateChanged = left?.status !== right?.status || left?.value !== right?.value;
        const sourceChanged = (left?.evidenceIds ?? []).join('/') !== (right?.evidenceIds ?? []).join('/');
        let change = '无变化';
        if (stateChanged) change = '金额或采用状态变化';
        else if (sourceChanged) change = '证据更新';
        else if (right?.status && right.status !== 'known') change = '仍待核验';
        return `<tr><td><div class="metric-title"><code class="metric-key">${escape(metric)}</code><span>${escape(itemName(metric))}</span></div></td>
          <td>${compareCell(left)}</td><td>${compareCell(right)}</td>
          <td><div class="comparison-detail"><strong>${change}</strong>${(stateChanged || sourceChanged || right?.status !== 'known') && right?.reason ? `<p>${escape(right.reason)}</p>` : ''}</div></td></tr>`;
      }).join('')}</tbody>
    </table></div>
  </section>${revisedDocuments.length ? `<section class="card detail-card comparison-impact"><h2>新增披露与影响</h2><ul class="source-list">${revisedDocuments.map((document, index) => {
    const impact = impacts[index];
    return `<li><div><h3>${escape(document.title)}</h3><p>${escape(displayDate(document.publishedAt))}${impact?.metrics?.length ? ` · ${escape(impact.metrics.map(itemName).join('、'))}` : ''}</p>
      ${impact?.resultIds?.length ? `<p>${impact.resultIds.length} 份已保存底稿关联此披露</p>` : ''}</div>${externalLink(document.url, '原件')}</li>`;
  }).join('')}</ul></section>` : ''}`;
}

const graphTypes = {
  company: '公司',
  document: '披露文件',
  evidence: '原文证据',
  fact: '事实',
  observation: '披露观测',
  metric: '采用分项',
  term: '映射术语',
  concept: '会计概念',
  standard: '会计依据',
  proposal: '映射提案',
  result: '底稿',
  case: '案例',
};

export function graphView(graph, selected, observations = []) {
  if (!graph.nodes.length) return empty('该时点暂无证据关系。');
  const observationById = new Map(observations.map(item => [item.id, item]));
  const groups = Map.groupBy(graph.nodes, node => node.type);
  const order = Object.keys(graphTypes);
  const entries = [...groups.entries()].sort(([a], [b]) => (order.indexOf(a) < 0 ? order.length : order.indexOf(a)) - (order.indexOf(b) < 0 ? order.length : order.indexOf(b)));
  return `<div class="graph-scroll"><div class="graph-stage" style="grid-template-columns: repeat(${entries.length}, minmax(100px, 1fr)); min-width: ${Math.max(450, entries.length * 135)}px">
    <svg class="graph-edges" aria-hidden="true"></svg>
    ${entries.map(([type, nodes]) => `<div class="graph-column">
      <h3>${escape(graphTypes[type] ?? type)}</h3>
      <div class="graph-nodes">${nodes.map(node => {
        const status = observationById.get(node.id)?.status;
        return `<button class="graph-node" type="button" data-node="${escape(node.id)}" aria-pressed="${node.id === selected}">${escape(node.label)}${status && status !== 'known' ? statusTag(status) : ''}</button>`;
      }).join('')}</div>
    </div>`).join('')}
  </div></div>
  <div id="graph-detail" class="graph-detail">${graphDetail(graph, selected)}</div>`;
}

export function graphDetail(graph, selected) {
  const node = graph.nodes.find(item => item.id === selected);
  if (!node) return '<p class="muted">选择节点查看关联与证据。</p>';
  const linked = graph.edges.filter(edge => edge.source === selected || edge.target === selected);
  return `<h3>${escape(node.label)}</h3>${node.summary ? `<p>${escape(node.summary)}</p>` : ''}
  ${node.url ? `<div class="card-actions">${externalLink(node.url, '查看正式发布')}</div>` : ''}<ul class="source-list">
    ${linked.map(edge => {
      const otherId = edge.source === selected ? edge.target : edge.source;
      const other = graph.nodes.find(item => item.id === otherId);
      return `<li><div><strong>${escape(edge.label)}</strong><p>${escape(other?.label ?? otherId)}</p></div><div class="evidence-links">${evidenceLinks(edge.evidenceIds)}</div></li>`;
    }).join('')}
  </ul>${linked.length ? '' : '<p class="muted">暂无关联证据。</p>'}`;
}

export function candidateReview(candidate) {
  return {
    ...candidate,
    type: 'candidate',
    term: itemName(candidate.observation.metric),
    concept: candidate.observation.value === undefined ? '待核验金额' : `${candidate.observation.value} ${candidate.observation.unit ?? ''}`,
    rationale: candidate.observation.reason,
    evidenceIds: [...new Set([candidate.valueEvidenceId, ...candidate.observation.evidenceIds].filter(Boolean))],
  };
}

export function reviewRecords(data) {
  const items = [...(data.proposals ?? []), ...(data.candidates ?? []).map(candidateReview)];
  const positions = new Map((data.reviewQueue ?? []).map(({ id, kind }, index) => [kind + ":" + id, index]));
  const position = (item) => positions.get((item.type === "candidate" ? "fact:" : "mapping:") + item.id) ?? positions.size;
  return items.sort((a, b) => position(a) - position(b));
}

function taskReviewButton(run, label = '查看任务复核') {
  return run?.reviewId ? `<button type="button" class="button small" data-review="${escape(run.reviewId)}" data-task="${escape(run.taskId)}">${label}${icon('right')}</button>` : '';
}

export function reviews(data, filter, agent) {
  const proposals = reviewRecords(data);
  const visible = proposals.filter(item => filter === 'all' || (item.status ?? 'pending') === 'pending');
  const active = agent.review?.item;
  return `${agent.run?.reviewId ? `<section class="card detail-card"><div class="review-heading"><h2>当前会话复核</h2>${active ? statusTag(active.status) : ''}</div>
      ${active ? `<p>${escape(active.term)} → ${escape(active.concept)}</p>` : ''}<div class="card-actions">${taskReviewButton(agent.run)}</div></section>` : ''}
    <div class="switcher" aria-label="复核状态">
      <button class="button small" type="button" data-review-filter="pending" aria-pressed="${filter === 'pending'}">待复核</button>
      <button class="button small" type="button" data-review-filter="all" aria-pressed="${filter === 'all'}">全部</button>
    </div>
    <section class="card">
      ${visible.length ? `<ul class="review-list">${visible.map(item => `<li class="review-item">
        <div class="review-heading"><h3>${escape(item.term)} <span aria-label="${item.type === 'candidate' ? '候选金额' : '映射至'}">${item.type === 'candidate' ? '·' : '→'}</span> ${escape(item.concept)}</h3>${statusTag(item.status ?? 'pending')}</div>
        <p class="description">${escape(item.rationale)}</p>
        <button class="button small" type="button" data-review="${escape(item.id)}">查看复核${icon('right')}</button>
      </li>`).join('')}</ul>` : empty(filter === 'all' ? '该时点暂无复核记录。' : '没有等待复核的提案。')}
    </section>`;
}

function agentEvents(events) {
  if (!Array.isArray(events) || events.length === 0) return '';
  return `<details class="review-section"><summary>运行记录（${events.length}）</summary>
    <ul class="event-list">${events.map(event => {
      if (typeof event === 'string') return `<li>${escape(event)}</li>`;
      const display = [event.type ?? event.event, event.tool ?? event.name, event.status, event.ref].filter(Boolean).join(' · ');
      return display ? `<li>${escape(display)}</li>` : '';
    }).join('')}</ul>
  </details>`;
}

function agentSources(events = []) {
  const sources = new Map();
  for (const { type, tool, source } of events) {
    if (type === 'mcp_call' && tool === 'evidence_get' && source?.id) sources.set(source.id, source);
  }
  if (!sources.size) return '';
  return `<section class="review-section"><h3>本轮回读原文</h3><ul class="source-list">${[...sources.values()].map(source =>
    `<li><button type="button" class="text-button" data-agent-source data-evidence="${escape(source.id)}">${icon('file')}${escape(source.title)} · PDF 第 ${escape(source.page)} 页${icon('right')}</button></li>`).join('')}</ul></section>`;
}

export function agentOutput(state) {
  if (state.pending) return '<p class="loading inline">正在等待 Nexent Agent 返回结果…</p>';
  const run = state.run;
  const reviewAction = run?.reviewId ? `<div class="card-actions">${taskReviewButton(run)}</div>` : '';
  if (state.error) return `<p class="alert" role="alert">${escape(state.error)}</p>${reviewAction}`;
  if (!run) return '';
  if (run.state === 'cancelled') return `<p class="alert" role="status">Agent 已停止。</p>${reviewAction}`;
  if (run.state === 'interrupted' || run.state === 'conflict') return `<p class="alert" role="status">${escape(run.error || 'Agent 本轮已中断。')}</p>${reviewAction}`;
  return `<section class="card detail-card form-stack">
    <div class="review-heading"><h2>运行结果</h2><span class="tag green">Nexent</span></div>
    ${run.answer ? `<div class="agent-answer">${escape(run.answer)}</div>` : '<p class="muted">Agent 本轮未返回文字答复。</p>'}
    ${agentSources(run.events)}
    ${run.taskId ? `<p class="muted">任务 <code>${escape(run.taskId)}</code>${run.conversationId != null ? ` · 会话 <code>${escape(run.conversationId)}</code>` : ''}</p>` : ''}
    ${agentEvents(run.events)}
    ${reviewAction}
  </section>`;
}

export function agentView(data, state) {
  const nexent = data.nexent;
  return `<div class="content-stack">
    <section class="card detail-card form-stack">
      <div class="review-heading"><div><h2>${escape(nexent?.agentName || '金融披露审查')}</h2></div>
        <span class="tag ${nexent?.configured ? 'green' : 'amber'}"><span class="dot"></span>${nexent?.configured ? '已配置连接' : '连接待配置'}</span>
      </div>
      <form id="agent-form" class="form-stack">
        <label class="field"><span>审查问题</span><textarea name="query" maxlength="4000" required placeholder="例如，哪些证据支持采用本期内部研发资本化新增？">${escape(state.query)}</textarea></label>
        <div class="card-actions">
          <button class="button primary" type="submit" ${!nexent?.configured || state.pending ? 'disabled' : ''}>${icon('spark')}运行 Agent</button>
          <button class="button danger" type="button" data-action="agent-stop" ${!state.pending ? 'hidden' : ''}>停止 Agent</button>
          ${nexent?.configured ? '' : '<span class="muted">配置 Nexent 服务后可启动审查。</span>'}
        </div>
      </form>
    </section>
    <div id="agent-output" aria-live="polite">${agentOutput(state)}</div>
  </div>`;
}

export function drawerFrame(title, content, kicker = '工作台', actions = '') {
  return `<header class="drawer-head"><div class="drawer-title-wrap"><p class="drawer-kicker">${escape(kicker)}</p>
    <h2 id="drawer-title">${escape(title)}</h2></div><div class="card-actions">${actions}<button type="button" class="icon-button" data-action="close" aria-label="关闭面板">${icon('close')}</button></div>
  </header><div class="drawer-body">${content}</div>`;
}

export function evidenceDrawer(data, context) {
  const { evidence, document } = data;
  const page = Number(evidence.page);
  const sourceUrl = safeUrl(data.sourceUrl || document.url);
  const preview = safeUrl(data.previewUrl);
  const region = evidence.region;
  const validRegion = preview && Array.isArray(region) && region.length === 4 && region.every(value => Number.isFinite(value) && value >= 0 && value <= 1) && region[2] > region[0] && region[3] > region[1];
  const regionStyle = validRegion ? `left:${region[0] * 100}%;top:${region[1] * 100}%;width:${(region[2] - region[0]) * 100}%;height:${(region[3] - region[1]) * 100}%` : '';
  const pages = `PDF 第 ${escape(page)} 页${evidence.printedPage ? ` · 纸面页码 ${escape(evidence.printedPage)}` : ''}`;
  const evidenceOptions = context?.ids?.length > 1 ? `<div class="tabs evidence-tabs" aria-label="分项证据">${context.ids.map((id, index) => `<button type="button" class="button small" data-evidence-choice="${escape(id)}" data-metric="${escape(context.metric)}" aria-pressed="${id === evidence.id}">证据 ${index + 1}</button>`).join('')}</div>` : '';
  const previous = context?.title ? `<section class="review-section"><h3>${escape(context.title)}</h3><p>${escape(context.reason)}</p></section>` : '';
  return drawerFrame(evidence.section || document.title, `<p class="drawer-meta"><strong>${escape(document.title)}</strong><br>
    ${escape(displayDate(document.publishedAt))} · ${pages}</p>
    ${evidenceOptions}
    <section class="quote-card"><h3>披露引文</h3><blockquote class="quote">${escape(evidence.quote)}</blockquote></section>
    <div class="pdf-panel">
      <div class="card-actions"><span class="muted">${validRegion ? '已标出证据位置' : '定位至原文整页'}</span>${externalLink(data.sourceUrl || document.url, '打开 PDF 原件')}</div>
      ${preview ? `<div class="pdf-stage"><img src="${preview}" data-native-pdf="${sourceUrl}" alt="PDF 原件第 ${escape(page)} 页">${validRegion ? `<span class="pdf-region" aria-hidden="true" style="${regionStyle}"></span>` : ''}</div>` : ''}
      ${!preview && sourceUrl && new URL(data.sourceUrl || document.url, location.origin).origin === location.origin ? `<iframe src="${sourceUrl}" title="PDF 原件第 ${escape(page)} 页"></iframe>` : ''}
    </div>
    ${previous}`, '原文证据');
}

function effectiveDate(value) {
  return value ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date(value)) : '';
}

function successorForm(proposal, data) {
  return `<details class="review-section"><summary>提交替代映射</summary>
    <form id="successor-form" class="form-stack" data-id="${escape(proposal.id)}" data-case-id="${escape(data.case.id)}" data-as-of="${escape(data.asOf)}">
      <label class="field"><span>原文术语</span><input name="term" value="${escape(proposal.term)}" readonly required></label>
      <label class="field"><span>目标概念</span><input name="concept" maxlength="180" value="${escape(proposal.concept)}" required></label>
      <label class="field"><span>替换理由</span><textarea name="rationale" maxlength="1500" required></textarea></label>
      <label class="field"><span>支持证据编号（每行一个）</span><textarea name="evidenceIds" required>${escape(proposal.evidenceIds.join('\n'))}</textarea></label>
      <label class="field"><span>反例证据编号（每行一个）</span><textarea name="counterEvidenceIds">${escape(proposal.counterEvidenceIds?.join('\n'))}</textarea></label>
      ${proposal.affectedObservationIds?.map(id => `<input type="hidden" name="affectedObservationIds" value="${escape(id)}">`).join('') ?? ''}
      <label class="field"><span>披露来源</span><select name="sourceId"><option value="">不限于单份原件</option>
        ${data.documents.map(doc => `<option value="${escape(doc.id)}" ${doc.id === proposal.sourceId ? 'selected' : ''}>${escape(doc.title)}</option>`).join('')}</select></label>
      <label class="field"><span>适用起始日</span><input type="date" name="effectiveFrom" value="${escape(effectiveDate(proposal.effectiveFrom))}"></label>
      <label class="field"><span>适用结束日（不含当天）</span><input type="date" name="effectiveTo" value="${escape(effectiveDate(proposal.effectiveTo))}"></label>
      <div class="card-actions"><button class="button primary" type="submit">提交提案</button></div>
      <p id="successor-error" class="alert" role="alert" hidden></p>
    </form></details>`;
}

export function reviewDrawer(proposal, data, scope, stale) {
  const available = !stale && (proposal.status ?? 'pending') === 'pending';
  const isCandidate = proposal.type === 'candidate';
  const affected = proposal.affectedObservationIds ?? [];
  const reviewer = proposal.reviewer ? `<section class="review-section"><h3>签核记录</h3><p>${escape(proposal.reviewer)} ${escape(displayDate(proposal.reviewedAt))}</p>${proposal.reason ? `<p>${escape(proposal.reason)}</p>` : ''}</section>` : '';
  return drawerFrame(proposal.term, `<div class="review-pane">
    <div class="review-heading"><p class="drawer-meta">${escape(data.case.company)} · ${escape(displayPeriod(data.case.period))} · ${escape(displayDate(data.asOf))}</p>${statusTag(proposal.status ?? 'pending')}</div>
    <section class="review-section"><h3>${isCandidate ? '候选金额' : '拟采用口径'}</h3><p>${escape(proposal.concept)}</p><p>${escape(proposal.rationale)}</p></section>
    ${proposal.supersedes || proposal.sourceId || proposal.effectiveFrom || proposal.effectiveTo ? `<section class="review-section"><h3>映射适用范围</h3>
      ${proposal.supersedes ? `<p>替换映射 ${escape(proposal.supersedes)}</p>` : ''}
      ${proposal.sourceId ? `<p>${escape(data.documents.find(doc => doc.id === proposal.sourceId)?.title ?? proposal.sourceId)}</p>` : ''}
      ${proposal.effectiveFrom ? `<p>自 ${escape(effectiveDate(proposal.effectiveFrom))} 起</p>` : ''}
      ${proposal.effectiveTo ? `<p>至 ${escape(effectiveDate(proposal.effectiveTo))}（不含当天）</p>` : ''}</section>` : ''}
    <section class="review-section"><h3>支持证据</h3><div class="evidence-links">${evidenceLinks(proposal.evidenceIds) || '<span class="muted">待补证</span>'}</div></section>
    ${proposal.counterEvidenceIds?.length ? `<section class="review-section"><h3>反例</h3><div class="evidence-links">${evidenceLinks(proposal.counterEvidenceIds)}</div></section>` : ''}
    ${affected.length ? `<section class="review-section"><h3>受影响分项</h3><p>${[...new Set(affected.map(id => itemName(data.result.items.find(item => item.observationIds?.includes(id))?.metric ?? proposal.concept)))].map(escape).join('、')}</p></section>` : ''}
    ${!isCandidate ? `<div id="assessment-output" aria-live="polite">${proposal.assessment ? assessmentOutput(proposal.assessment) : ''}</div>` : ''}
    ${reviewer}
    ${stale ? '<p class="muted">该提案已有新修订。请在新修订所在的复核范围继续。</p>' : ''}
    ${available ? `<form id="review-form" class="card-actions" data-id="${escape(proposal.id)}" data-type="${isCandidate ? 'candidate' : 'mapping'}" data-case-id="${escape(scope.caseId)}" data-as-of="${escape(scope.asOf)}" data-task-id="${escape(scope.taskId)}">
      <label class="field"><span>决定理由</span><textarea name="reason" maxlength="2000" required></textarea></label>
      ${!isCandidate ? '<button class="button" type="button" data-action="assess-review">评估影响</button>' : ''}
      <button class="button primary" type="submit" name="decision" value="accept">批准</button>
      <button class="button danger" type="submit" name="decision" value="reject">驳回</button>
      <button class="button" type="submit" name="decision" value="request-evidence">要求补证</button>
      <p id="review-error" class="alert" role="alert" hidden></p>
    </form>` : ''}
    ${!stale && !isCandidate && proposal.status === 'accepted' ? successorForm(proposal, data) : ''}
  </div>`, '人工复核');
}

export function assessmentOutput(assessment) {
  const allowed = assessment.verdict === 'eligible';
  return `<section class="review-section"><div class="review-heading"><h3>影响评估</h3><span class="tag ${allowed ? 'green' : 'amber'}">${allowed ? '具备采用条件' : '待解决约束'}</span></div>
    ${assessment.metrics?.length ? `<p>涉及 ${escape(assessment.metrics.map(itemName).join('、'))}</p>` : ''}
    ${assessment.checks?.length ? `<ul class="source-list">${assessment.checks.map(check => `<li><span>${escape(check.label)}</span><span class="tag ${check.passed ? 'green' : 'amber'}">${check.passed ? '通过' : '待处理'}</span></li>`).join('')}</ul>` : ''}
  </section>`;
}
