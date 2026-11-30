import { amount, displayDate, empty, escape, evidenceButton, evidenceLinks, icon, itemName, resultValue } from './ui.js';
import {
  agentOutput, agentView, assessmentOutput, candidateReview, caseControls, compareFrame, comparison, connection, drawerFrame,
  evidenceDrawer, graphDetail, graphView, navigation, navLink, overview, pageHeading, reviewDrawer, reviewRecords,
  reviews, toolbar,
} from './views.js';

const main = document.querySelector('#main');
const drawer = document.querySelector('#drawer');
const state = {
  cases: [],
  data: null,
  nexent: null,
  loading: true,
  error: '',
  reviewFilter: 'pending',
  compareRange: {},
  agent: {},
  graph: null,
  graphSelection: '',
};

let loadGeneration = 0;
let drawerGeneration = 0;
let graphObserver;
let drawerReturn;
let drawerStack = [];
let noticeTimer;
let afterLogin;

function readRoute() {
  const params = new URLSearchParams(window.location.search);
  const hash = window.location.hash.slice(1);
  return {
    view: Object.hasOwn(navigation, hash) ? hash : 'overview',
    caseId: params.get('case') ?? '',
    asOf: params.get('asOf') ?? '',
  };
}

state.route = readRoute();

function routeUrl(route) {
  const params = new URLSearchParams();
  if (route.caseId) params.set('case', route.caseId);
  if (route.asOf) params.set('asOf', route.asOf);
  const search = params.size ? `?${params}` : '';
  return `${window.location.pathname}${search}#${route.view}`;
}

function setRoute(update, { replace = false } = {}) {
  const next = { ...state.route, ...update };
  window.history[replace ? 'replaceState' : 'pushState'](null, '', routeUrl(next));
  return updateRoute(next);
}

function updateRoute(next) {
  const previous = state.route;
  state.route = next;
  const contextChanged = next.caseId !== previous.caseId || next.asOf !== previous.asOf;
  if (contextChanged) {
    state.compareRange = {};
    state.agent = {};
    state.graphSelection = '';
  }
  if (contextChanged || !state.data) return loadWorkbench();
  render();
}

function endpoint(path, params = {}) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value != null && value !== ''));
  return `/api${path}${query.size ? `?${query}` : ''}`;
}

async function api(path, { params, body, signal } = {}) {
  const formBody = body instanceof FormData;
  const response = await fetch(endpoint(path, params), {
    signal,
    ...(body === undefined ? {} : {
      method: 'POST',
      ...(formBody ? { body } : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(payload?.error?.message ?? `请求失败（${response.status}）`);
    error.code = payload?.error?.code;
    error.status = response.status;
    throw error;
  }
  if (payload == null) throw new Error('服务未返回可读取的数据');
  return payload;
}

function caseQuery() {
  return { caseId: state.data.case.id, asOf: state.data.asOf };
}

function message(error) {
  return error instanceof Error ? error.message : '请求失败，请重试。';
}

function notify(messageText) {
  const notice = document.querySelector('#notice');
  notice.textContent = messageText;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.textContent = ''; }, 3200);
}

async function initialize() {
  const params = new URLSearchParams(window.location.search);
  const requestedEvidence = params.get('evidence');
  try {
    const payload = await api('/cases');
    state.cases = payload.cases;
    state.nexent = payload.nexent;
    await loadWorkbench();
    if (requestedEvidence && !state.error && state.data?.case.id === params.get('case')) {
      await openEvidence(requestedEvidence, undefined, false, { ...caseQuery(), at: params.get('at') });
    }
  } catch (error) {
    state.error = message(error);
    state.loading = false;
    render();
  }
}

async function loadWorkbench() {
  const generation = ++loadGeneration;
  const caseId = state.cases.some(info => info.id === state.route.caseId) ? state.route.caseId : state.cases[0]?.id;
  if (!caseId) {
    state.loading = false;
    render();
    return;
  }
  state.loading = true;
  state.error = '';
  render();
  try {
    const data = await api('/workbench', { params: { caseId, asOf: state.route.asOf } });
    if (generation !== loadGeneration) return;
    state.data = data;
    state.graph = null;
    state.nexent = data.nexent ?? state.nexent;
    state.route = { ...state.route, caseId: data.case.id, asOf: displayDate(data.asOf) };
    window.history.replaceState(null, '', routeUrl(state.route));
  } catch (error) {
    if (generation !== loadGeneration) return;
    state.error = message(error);
  } finally {
    if (generation === loadGeneration) {
      state.loading = false;
      render();
    }
  }
}

function renderChrome() {
  const pending = state.data && reviewRecords(state.data).filter(item => (item.status ?? 'pending') === 'pending').length;
  document.querySelector('#navigation').innerHTML = Object.keys(navigation).map(view => navLink(view, state.route.view, view === 'reviews' ? pending : 0)).join('');
  document.querySelector('#sidebar-footer').innerHTML = connection(state.nexent);
  const canImport = !state.loading && !state.error;
  document.querySelector('#topbar').innerHTML = toolbar(state.route.view, canImport && state.data, canImport);
}

function updateLinks() {
  for (const link of document.querySelectorAll('a[data-view]')) {
    link.href = routeUrl({ ...state.route, view: link.dataset.view });
  }
  document.querySelector('.brand').href = routeUrl({ ...state.route, view: 'overview' });
}

function render() {
  graphObserver?.disconnect();
  renderChrome();
  if (state.loading) {
    main.innerHTML = '<p class="loading" role="status">正在读取披露资料…</p>';
  } else if (state.error) {
    main.innerHTML = empty(state.error, '<button class="button" type="button" data-action="retry">重新加载</button>');
  } else if (!state.data) {
    main.innerHTML = empty('工作区尚无披露案例。');
  } else {
    const { data, route } = state;
    const sections = {
      overview: () => overview(data),
      compare: () => compareFrame(data, state.compareRange),
      graph: () => '<section class="card detail-card"><h2>披露、证据与金额记录</h2><div id="graph-output" aria-live="polite"></div></section>',
      reviews: () => reviews(data, state.reviewFilter, state.agent),
      agent: () => agentView(data, state.agent),
    };
    main.innerHTML = pageHeading(data, route.view) + caseControls(data, state.cases) + sections[route.view]();
    if (route.view === 'compare') void loadComparison(document.querySelector('#compare-form'));
    if (route.view === 'graph') void loadGraph();
    if (route.view === 'agent' || route.view === 'reviews') void restoreAgent();
  }
  updateLinks();
}

async function loadComparison(form) {
  const output = document.querySelector('#comparison-output');
  const data = new FormData(form);
  const range = { before: data.get('before'), after: data.get('after') };
  state.compareRange = range;
  if (range.before > range.after) {
    output.innerHTML = '<p class="alert" role="alert">基线截止日应早于或等于复核截止日。</p>';
    return;
  }
  output.innerHTML = '<p class="loading inline">正在比较披露时点…</p>';
  const requestMark = Symbol();
  output.requestMark = requestMark;
  try {
    const payload = await api('/compare', { params: { caseId: state.data.case.id, ...range } });
    if (output.isConnected && output.requestMark === requestMark) output.innerHTML = comparison(payload, range);
  } catch (error) {
    if (output.isConnected && output.requestMark === requestMark) output.innerHTML = `<p class="alert" role="alert">${escape(message(error))}</p>`;
  }
}

function drawGraphEdges() {
  const stage = document.querySelector('.graph-stage');
  if (!stage || !state.graph) return;
  const bounds = stage.getBoundingClientRect();
  const positions = new Map([...stage.querySelectorAll('[data-node]')].map(button => {
    const rect = button.getBoundingClientRect();
    return [button.dataset.node, {
      left: rect.left - bounds.left,
      right: rect.right - bounds.left,
      centerY: rect.top - bounds.top + rect.height / 2,
    }];
  }));
  const svg = stage.querySelector('.graph-edges');
  svg.replaceChildren();
  for (const edge of state.graph.edges) {
    const source = positions.get(edge.source);
    const target = positions.get(edge.target);
    if (!source || !target || edge.source === edge.target) continue;
    const rightToLeft = source.left > target.left;
    const sameColumn = source.left === target.left;
    const start = rightToLeft ? source.left : source.right;
    const end = rightToLeft || sameColumn ? target.right : target.left;
    const offset = Math.max(9, Math.min(26, Math.abs(end - start) * 0.45));
    const controlStart = start + (rightToLeft ? -offset : offset);
    const controlEnd = end + (rightToLeft || sameColumn ? offset : -offset);
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', `M${start} ${source.centerY} C${controlStart} ${source.centerY}, ${controlEnd} ${target.centerY}, ${end} ${target.centerY}`);
    if (edge.source === state.graphSelection || edge.target === state.graphSelection) path.classList.add('active');
    svg.append(path);
  }
}

async function loadGraph() {
  const output = document.querySelector('#graph-output');
  output.innerHTML = '<p class="loading inline">正在读取证据关系…</p>';
  try {
    const graph = state.graph ?? await api('/graph', { params: caseQuery() });
    if (!output.isConnected) return;
    state.graph = graph;
    output.innerHTML = graphView(graph, state.graphSelection, state.data.result.items.flatMap(item => item.observations ?? []));
    const stage = output.querySelector('.graph-stage');
    if (stage) {
      drawGraphEdges();
      graphObserver = new ResizeObserver(drawGraphEdges);
      graphObserver.observe(stage);
    }
  } catch (error) {
    if (output.isConnected) output.innerHTML = `<p class="alert" role="alert">${escape(message(error))}</p>`;
  }
}

function selectGraphNode(target) {
  state.graphSelection = target.dataset.node;
  const stage = document.querySelector('.graph-stage');
  for (const button of stage.querySelectorAll('[data-node]')) {
    button.setAttribute('aria-pressed', String(button === target));
  }
  document.querySelector('#graph-detail').innerHTML = graphDetail(state.graph, state.graphSelection);
  drawGraphEdges();
}

function updateDrawer(content, focus = false) {
  drawer.innerHTML = content;
  if (drawerStack.length) {
    const control = drawer.querySelector('.drawer-head .card-actions');
    control?.insertAdjacentHTML('afterbegin', '<button type="button" class="button small" data-action="drawer-back">返回</button>');
  }
  drawer.scrollTop = 0;
  if (focus) drawer.querySelector('[autofocus], [data-action="close"]')?.focus();
}

function openDrawer(content) {
  const generation = ++drawerGeneration;
  if (drawer.open) {
    const fragment = document.createDocumentFragment();
    const previousFocus = document.activeElement;
    const scroll = drawer.scrollTop;
    fragment.append(...drawer.childNodes);
    drawerStack.push({ fragment, previousFocus, scroll });
    updateDrawer(content, true);
  } else {
    drawerReturn = document.activeElement;
    drawerStack = [];
    updateDrawer(content);
    drawer.showModal();
    drawer.querySelector('[autofocus], [data-action="close"]')?.focus();
  }
  return generation;
}

function goBackInDrawer() {
  ++drawerGeneration;
  const previous = drawerStack.pop();
  if (!previous) {
    drawer.close();
    return;
  }
  drawer.replaceChildren(previous.fragment);
  drawer.scrollTop = previous.scroll;
  previous.previousFocus?.focus({ preventScroll: true });
}

function metricContext(metric) {
  const item = state.data.result.items.find(entry => entry.metric === metric);
  return item && { metric, title: itemName(metric), reason: item.reason, ids: item.evidenceIds };
}

async function openEvidence(id, context, replace = false, scope) {
  const loading = drawerFrame('原文证据', '<p class="loading inline">正在读取披露原文…</p>', '证据阅读');
  const generation = replace ? ++drawerGeneration : openDrawer(loading);
  if (replace) updateDrawer(loading, true);
  try {
    const payload = await api(`/evidence/${encodeURIComponent(id)}`, { params: scope });
    if (drawer.open && generation === drawerGeneration) {
      updateDrawer(evidenceDrawer(payload, context), true);
      if (replace) drawer.querySelector('.evidence-tabs [aria-pressed="true"]')?.focus({ preventScroll: true });
    }
  } catch (error) {
    if (drawer.open && generation === drawerGeneration) updateDrawer(drawerFrame('原文证据', `<p class="alert" role="alert">${escape(message(error))}</p>`), true);
  }
}

async function openReview(id, scope, replace = false) {
  const data = state.data;
  const loading = drawerFrame('人工复核', '<p class="loading inline">正在读取复核资料…</p>');
  const generation = replace ? ++drawerGeneration : openDrawer(loading);
  if (replace) updateDrawer(loading, true);
  try {
    const record = await api(`/reviews/${encodeURIComponent(id)}`, { params: scope });
    if (scope.taskId === state.agent.run?.taskId && id === state.agent.run?.reviewId) state.agent.review = record;
    if (drawer.open && generation === drawerGeneration) {
      const item = record.kind === 'candidate' ? candidateReview(record.item) : record.item;
      updateDrawer(reviewDrawer(item, data, scope, record.stale), true);
    }
  } catch (error) {
    if (drawer.open && generation === drawerGeneration) updateDrawer(drawerFrame('人工复核', `<p class="alert" role="alert">${escape(message(error))}</p>`), true);
  }
}

function showError(target, error) {
  target.textContent = message(error);
  target.hidden = false;
}

function formReviewScope(form) {
  return { caseId: form.dataset.caseId, asOf: form.dataset.asOf, taskId: form.dataset.taskId };
}

async function submitReview(form, submitter) {
  const fields = new FormData(form);
  const decision = submitter?.value;
  if (!decision || !fields.get('reason').trim()) {
    notify('请填写决定理由。');
    return;
  }
  const buttons = [...form.querySelectorAll('[type="submit"]')];
  const errorOutput = form.querySelector('#review-error');
  errorOutput.hidden = true;
  buttons.forEach(button => { button.disabled = true; });
  try {
    if (fields.get('secret')) await api('/session', { body: { secret: fields.get('secret') } });
    const route = form.dataset.type === 'candidate' ? 'fact-candidates' : 'reviews';
    const scope = formReviewScope(form);
    const id = form.dataset.id;
    await api(`/${route}/${encodeURIComponent(id)}/decision`, { params: scope, body: { decision, reason: fields.get('reason').trim() } });
    state.reviewFilter = 'all';
    await Promise.all([openReview(id, scope, true), loadWorkbench()]);
    notify('复核决定已记录。');
  } catch (error) {
    if (form.isConnected && error.status === 401 && !form.elements.secret) {
      form.insertAdjacentHTML('afterbegin', '<label class="field"><span>审阅密钥</span><input type="password" name="secret" autocomplete="current-password" required></label>');
      form.elements.secret.focus();
    }
    if (form.isConnected) showError(errorOutput, error);
  } finally {
    buttons.forEach(button => { button.disabled = false; });
  }
}

async function assessReview(button) {
  const form = button.form;
  const errorOutput = form.querySelector('#review-error');
  const output = drawer.querySelector('#assessment-output');
  const secret = form.elements.secret;
  errorOutput.hidden = true;
  if (secret && !secret.value && !secret.reportValidity()) return;
  button.disabled = true;
  try {
    if (secret?.value) await api('/session', { body: { secret: secret.value } });
    const assessment = await api(`/reviews/${encodeURIComponent(form.dataset.id)}/assessment`, { params: formReviewScope(form), body: {} });
    if (output.isConnected) output.innerHTML = assessmentOutput(assessment);
  } catch (error) {
    if (errorOutput.isConnected) showError(errorOutput, error);
  } finally {
    button.disabled = false;
  }
}

async function submitSuccessor(form) {
  const button = form.querySelector('[type="submit"]');
  const errorOutput = form.querySelector('#successor-error');
  const fields = new FormData(form);
  const { caseId, asOf } = formReviewScope(form);
  const evidenceIds = name => String(fields.get(name)).split('\n').map(id => id.trim()).filter(Boolean);
  button.disabled = true;
  errorOutput.hidden = true;
  try {
    const proposal = await api('/reviews', { body: {
      caseId, asOf,
      supersedes: form.dataset.id,
      term: fields.get('term'),
      concept: fields.get('concept'),
      rationale: fields.get('rationale'),
      evidenceIds: evidenceIds('evidenceIds'),
      counterEvidenceIds: evidenceIds('counterEvidenceIds'),
      affectedObservationIds: fields.getAll('affectedObservationIds'),
      sourceId: fields.get('sourceId') || undefined,
      effectiveFrom: fields.get('effectiveFrom') || undefined,
      effectiveTo: fields.get('effectiveTo') || undefined,
    } });
    if (form.isConnected) await openReview(proposal.id, { caseId, asOf: proposal.reviewAsOf }, true);
    notify('替代映射已提交复核。');
  } catch (error) {
    if (form.isConnected) showError(errorOutput, error);
  } finally {
    button.disabled = false;
  }
}

async function requireSession(resume) {
  if (!state.nexent?.requiresReviewer) return resume();
  try {
    const session = await api('/session');
    if (session.authenticated) return resume();
    afterLogin = resume;
    openDrawer(drawerFrame('审阅者登录', `<form id="session-form" class="form-stack">
      <label class="field"><span>审阅密钥</span><input type="password" name="secret" autocomplete="current-password" required autofocus></label>
      <div class="card-actions"><button class="button primary" type="submit">登录</button></div>
      <p id="session-error" role="alert" class="alert" hidden></p>
    </form>`));
  } catch (error) {
    notify(message(error));
  }
}

async function submitSession(form) {
  const button = form.querySelector('button');
  const errorOutput = form.querySelector('#session-error');
  button.disabled = true;
  errorOutput.hidden = true;
  try {
    await api('/session', { body: { secret: form.elements.secret.value } });
    if (!form.isConnected) return;
    const resume = afterLogin;
    await new Promise(resolve => {
      drawer.addEventListener('close', resolve, { once: true });
      drawer.close();
    });
    void resume?.();
  } catch (error) {
    if (form.isConnected) showError(errorOutput, error);
  } finally {
    button.disabled = false;
  }
}

function searchDrawer() {
  return drawerFrame('搜索证据', `<form id="search-form" class="form-grid">
    <label class="field wide"><span>关键词</span><input name="query" maxlength="250" required autofocus placeholder="输入报告条目、金额或关键词"></label>
    <button class="button primary" type="submit">${icon('search')}搜索</button>
  </form><div id="search-output" aria-live="polite"></div>`, '证据检索');
}

async function submitSearch(form) {
  const query = form.elements.query.value.trim();
  if (!query) return;
  const output = document.querySelector('#search-output');
  output.innerHTML = '<p class="loading inline">正在检索披露证据…</p>';
  const requestMark = Symbol();
  output.requestMark = requestMark;
  try {
    const payload = await api('/search', { params: { ...caseQuery(), q: query } });
    if (!output.isConnected || output.requestMark !== requestMark) return;
    const hits = Array.isArray(payload) ? payload : payload.hits ?? payload.results ?? [];
    output.innerHTML = hits.length ? `<ul class="source-list">${hits.map(hit => {
      const item = hit.evidence ?? hit;
      return `<li><div><h3>${escape(item.section || hit.title || hit.document?.title || '披露证据')}</h3>
        <p>${escape(item.quote || item.excerpt || hit.snippet || '')}</p></div>
        ${evidenceButton(item.evidenceId ?? item.id)}</li>`;
    }).join('')}</ul>` : empty('该截止日未找到匹配的证据。');
  } catch (error) {
    if (output.isConnected && output.requestMark === requestMark) output.innerHTML = `<p class="alert" role="alert">${escape(message(error))}</p>`;
  }
}

function importDrawer() {
  return drawerFrame('导入年报', `<form id="import-form" class="form-stack" enctype="multipart/form-data">
    <label class="field"><span>年报 PDF</span><input name="pdf" type="file" accept=".pdf,application/pdf" required></label>
    <div class="form-grid">
      <label class="field"><span>公司简称</span><input name="company" maxlength="120" required></label>
      <label class="field"><span>证券代码</span><input name="ticker" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required></label>
      <label class="field"><span>报告年度</span><input name="period" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" required></label>
    </div>
    <label class="field"><span>披露名称</span><input name="title" maxlength="255" required></label>
    <label class="field"><span>披露日期</span><input name="publishedAt" type="date" required></label>
    <label class="field"><span>原件公开链接</span><input name="url" type="url" maxlength="1500" required></label>
    <div class="card-actions"><button type="submit" class="button primary">${icon('import')}上传并解析</button><span id="import-progress" class="muted" role="status" hidden>正在识别合并利润表…</span></div>
    <p id="import-error" class="alert" role="alert" hidden></p>
  </form>`, '披露资料');
}

async function importDisclosure(form) {
  if (!form.elements.pdf.files.length) return;
  const button = form.querySelector('[type="submit"]');
  const errorOutput = form.querySelector('#import-error');
  const progress = form.querySelector('#import-progress');
  button.disabled = true;
  errorOutput.hidden = true;
  progress.hidden = false;
  try {
    const imported = await api('/knowledge/pdf', { body: new FormData(form) });
    const catalogue = await api('/cases');
    state.cases = catalogue.cases;
    if (drawer.open && form.isConnected) drawer.close();
    const route = { caseId: imported.caseId, asOf: displayDate(imported.asOf), view: 'overview' };
    if (state.route.caseId === route.caseId && state.route.asOf === route.asOf && state.route.view === route.view) await loadWorkbench();
    else await setRoute(route);
    notify('年报已导入，合并利润总额可查阅。');
  } catch (error) {
    showError(errorOutput, error);
  } finally {
    progress.hidden = true;
    button.disabled = false;
  }
}

async function saveResult(button) {
  button.disabled = true;
  try {
    const payload = await api('/results', { body: { ...caseQuery(), expectedBasis: state.data.result.basis } });
    const id = payload.resultId ?? payload.id ?? payload.result?.id;
    notify(id ? `底稿已保存 · ${id}` : '底稿已保存。');
  } catch (error) {
    notify(message(error));
  } finally {
    button.disabled = false;
  }
}

async function openResults() {
  const title = '已保存底稿';
  const generation = openDrawer(drawerFrame(title, '<p class="loading inline">正在读取已保存底稿…</p>'));
  try {
    const payload = await api('/results', { params: { caseId: state.data.case.id } });
    if (generation !== drawerGeneration) return;
    const results = payload.results;
    const list = results.length ? `<ul class="source-list">${results.map(result => {
      const summary = resultValue(result);
      return `<li><div><h3>${escape(displayDate(result.asOf))} · ${summary.label}</h3><p>${amount(summary.value, '元', true)}</p></div>
        <button class="button small" type="button" data-result="${escape(result.id)}">查看底稿${icon('right')}</button></li>`;
    }).join('')}</ul>` : empty('当前案例还没有保存底稿。');
    updateDrawer(drawerFrame(title, list), true);
  } catch (error) {
    if (generation === drawerGeneration) updateDrawer(drawerFrame(title, `<p role="alert" class="alert">${escape(message(error))}</p>`), true);
  }
}

async function openSavedResult(id, replay = false) {
  const title = replay ? '底稿复算' : '底稿详情';
  const loading = replay ? '正在按保存时的知识版本复算…' : '正在读取已保存底稿…';
  const generation = openDrawer(drawerFrame(title, `<p class="loading inline">${loading}</p>`));
  try {
    const result = await api(`/results/${encodeURIComponent(id)}${replay ? '/replay' : ''}`);
    if (generation !== drawerGeneration) return;
    const summary = resultValue(result);
    const entries = result.items.map(item => `<li><div><h3>${escape(itemName(item.metric))}</h3><p>${escape(item.reason)}</p></div>
      <div>${amount(item.value, item.unit)}<div class="evidence-links">${evidenceLinks(item.evidenceIds)}</div></div></li>`).join('');
    const version = result.at ? `<p class="drawer-meta">知识版本 ${escape(result.at)}</p>` : '';
    const content = `${version}<section class="review-section"><h3>${summary.label}</h3><p>${amount(summary.value)}</p></section><ul class="source-list">${entries}</ul>`;
    const action = !replay && result.at ? `<button class="button small" type="button" data-result-replay="${escape(result.id)}">按保存版本复算</button>` : '';
    updateDrawer(drawerFrame(`${displayDate(result.asOf)} · ${title}`, content, '底稿', action), true);
  } catch (error) {
    if (generation === drawerGeneration) updateDrawer(drawerFrame(title, `<p role="alert" class="alert">${escape(message(error))}</p>`), true);
  }
}

async function runAgent(form) {
  const query = form.elements.query.value.trim();
  if (!query || state.agent.pending) return;
  const previous = state.agent.run;
  const newTaskId = previous?.taskId ? undefined : crypto.randomUUID();
  const current = { query, pending: true, taskId: previous?.taskId ?? newTaskId };
  state.agent = current;
  const context = caseQuery();
  try { sessionStorage.setItem(`mingzheng-task:${context.caseId}:${context.asOf}`, current.taskId); } catch { /* Storage can be disabled. */ }
  const inputButton = form.querySelector('[type="submit"]');
  const stop = form.querySelector('[data-action="agent-stop"]');
  inputButton.disabled = true;
  stop.hidden = false;
  const output = document.querySelector('#agent-output');
  output.innerHTML = agentOutput(current);
  try {
    current.run = await api('/agent/run', { body: { ...context, query, taskId: previous?.taskId, newTaskId } });
  } catch (error) {
    current.error = message(error);
    const stored = await api(`/agent/tasks/${encodeURIComponent(current.taskId)}`).catch(() => null);
    if (stored?.taskId) current.run = stored;
  } finally {
    await refreshTaskReview(current);
    current.pending = false;
    if (output.isConnected && state.agent === current) {
      output.innerHTML = agentOutput(current);
      inputButton.disabled = false;
      stop.hidden = true;
    } else if (state.agent === current && (state.route.view === 'agent' || state.route.view === 'reviews')) {
      render();
    }
  }
}

async function refreshTaskReview(current) {
  const run = current.run;
  if (!run?.reviewId || current !== state.agent) return;
  const { taskId, caseId, asOf } = run;
  const record = await api(`/reviews/${encodeURIComponent(run.reviewId)}`, { params: { taskId, caseId, asOf } }).catch(() => null);
  if (current === state.agent && current.run === run) current.review = record;
}

async function restoreAgent() {
  if (!state.nexent?.configured || state.agent.taskId || state.agent.restoring) return;
  const context = caseQuery();
  let taskId;
  try { taskId = sessionStorage.getItem(`mingzheng-task:${context.caseId}:${context.asOf}`); } catch { return; }
  if (!taskId) return;
  const current = state.agent;
  current.restoring = true;
  const task = await api(`/agent/tasks/${encodeURIComponent(taskId)}`).catch(() => null);
  current.restoring = false;
  if (state.agent !== current || task?.caseId !== context.caseId || task.asOf !== context.asOf) return;
  current.taskId = task.taskId;
  current.run = task;
  current.pending = task.state === 'running';
  await refreshTaskReview(current);
  if (state.agent === current && (state.route.view === 'agent' || state.route.view === 'reviews')) render();
  if (current.pending) void pollAgent(current);
}

async function pollAgent(current) {
  while (current === state.agent && current.pending) {
    await new Promise(resolve => setTimeout(resolve, 1800));
    if (current !== state.agent) return;
    const task = await api(`/agent/tasks/${encodeURIComponent(current.taskId)}`).catch(() => null);
    if (task && task.state !== 'running' && current === state.agent) {
      current.run = task;
      current.pending = false;
      await refreshTaskReview(current);
      if (current === state.agent && (state.route.view === 'agent' || state.route.view === 'reviews')) render();
    }
  }
}

async function stopAgent(button) {
  const taskId = state.agent.taskId;
  if (!state.agent.pending || !taskId) return;
  button.disabled = true;
  try {
    await api(`/agent/tasks/${encodeURIComponent(taskId)}/cancel`, { body: {} });
    notify('停止请求已提交。');
  } catch (error) {
    notify(message(error));
  } finally {
    button.disabled = false;
  }
}

document.addEventListener('click', event => {
  const target = event.target.closest('button, a');
  if (!target) return;
  if (target.classList.contains('skip')) {
    event.preventDefault();
    main.focus();
    main.scrollIntoView({ block: 'start' });
    return;
  }
  const view = target.dataset.view ?? (target.classList.contains('brand') ? 'overview' : '');
  if (view && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
    event.preventDefault();
    if (view !== state.route.view) {
      if (drawer.open) drawer.close();
      void setRoute({ view });
      main.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
    return;
  }
  if (target.dataset.evidence) {
    target.focus({ preventScroll: true });
    const run = target.hasAttribute('data-agent-source') && state.agent.run;
    const scope = run ? { caseId: run.caseId, asOf: run.asOf, at: run.at } : undefined;
    void openEvidence(target.dataset.evidence, undefined, false, scope);
    return;
  }
  if (target.dataset.evidenceChoice) {
    void openEvidence(target.dataset.evidenceChoice, metricContext(target.dataset.metric), true);
    return;
  }
  if (target.dataset.node) {
    selectGraphNode(target);
    return;
  }
  if (target.dataset.review) {
    target.focus({ preventScroll: true });
    const scope = { ...caseQuery(), taskId: target.dataset.task };
    void requireSession(() => openReview(target.dataset.review, scope));
    return;
  }
  if (target.dataset.result) {
    void openSavedResult(target.dataset.result);
    return;
  }
  if (target.dataset.resultReplay) {
    void openSavedResult(target.dataset.resultReplay, true);
    return;
  }
  if (target.dataset.reviewFilter) {
    state.reviewFilter = target.dataset.reviewFilter;
    render();
    document.querySelector(`[data-review-filter="${state.reviewFilter}"]`).focus();
    return;
  }
  const actions = {
    close: () => drawer.close(),
    'drawer-back': goBackInDrawer,
    retry: () => state.cases.length ? loadWorkbench() : initialize(),
    search: () => openDrawer(searchDrawer()),
    import: () => requireSession(() => openDrawer(importDrawer())),
    save: () => requireSession(() => saveResult(target)),
    'saved-results': openResults,
    'agent-stop': () => stopAgent(target),
    'assess-review': () => assessReview(target),
    'item-evidence': () => {
      const context = metricContext(target.dataset.metric);
      target.focus({ preventScroll: true });
      if (context?.ids?.length) void openEvidence(context.ids[0], context);
    },
  };
  if (Object.hasOwn(actions, target.dataset.action)) void actions[target.dataset.action]();
});

document.addEventListener('change', event => {
  const target = event.target;
  if (target.id === 'company-select') {
    const samePeriod = state.cases.find(info => info.ticker === target.value && info.period === state.data.case.period);
    const next = samePeriod ?? state.cases.find(info => info.ticker === target.value);
    if (next) void setRoute({ caseId: next.id, asOf: '' });
  }
  if (target.id === 'period-select' && target.value) void setRoute({ caseId: target.value, asOf: '' });
  if (target.id === 'as-of' && target.validity.valid && target.value) void setRoute({ asOf: target.value });
});

document.addEventListener('input', event => {
  if (event.target.form?.id === 'agent-form') state.agent.query = event.target.value;
});

document.addEventListener('submit', event => {
  const form = event.target;
  const actions = {
    'compare-form': () => loadComparison(form),
    'search-form': () => submitSearch(form),
    'review-form': () => submitReview(form, event.submitter),
    'successor-form': () => requireSession(() => submitSuccessor(form)),
    'import-form': () => importDisclosure(form),
    'agent-form': () => requireSession(() => runAgent(form)),
    'session-form': () => submitSession(form),
  };
  if (!Object.hasOwn(actions, form.id)) return;
  event.preventDefault();
  void actions[form.id]();
});

drawer.addEventListener('close', () => {
  ++drawerGeneration;
  drawerStack = [];
  drawer.replaceChildren();
  if (drawerReturn?.isConnected) drawerReturn.focus({ preventScroll: true });
  drawerReturn = null;
  afterLogin = null;
});

drawer.addEventListener('error', event => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || !image.dataset.nativePdf) return;
  const panel = image.closest('.pdf-panel');
  const url = new URL(image.dataset.nativePdf, window.location.origin);
  panel.querySelector('.muted').textContent = '定位至原文整页';
  const stage = image.parentElement;
  if (url.origin !== window.location.origin) {
    stage.remove();
    return;
  }
  const frame = document.createElement('iframe');
  frame.src = url.href;
  frame.title = image.alt;
  stage.replaceWith(frame);
}, true);

drawer.addEventListener('click', event => {
  if (event.target === drawer) {
    const rect = drawer.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right) drawer.close();
  }
});

window.addEventListener('popstate', () => {
  if (drawer.open) drawer.close();
  void updateRoute(readRoute());
});
window.addEventListener('hashchange', () => {
  if (window.location.hash === '#main') return;
  const route = readRoute();
  if (route.view !== state.route.view) void updateRoute(route);
});

render();
void initialize();
