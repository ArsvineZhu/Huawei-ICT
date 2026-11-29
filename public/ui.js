const shapes = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.2"/><rect x="14" y="3" width="7" height="7" rx="1.2"/><rect x="3" y="14" width="7" height="7" rx="1.2"/><rect x="14" y="14" width="7" height="7" rx="1.2"/>',
  compare: '<path d="M8 3v18m8-18v18M3 8h4m10 0h4M3 16h4m10 0h4"/>',
  network: '<rect x="9" y="3" width="6" height="5" rx="1"/><rect x="3" y="16" width="6" height="5" rx="1"/><rect x="15" y="16" width="6" height="5" rx="1"/><path d="M12 8v4m-6 4v-4h12v4"/>',
  review: '<rect x="5" y="4" width="14" height="17" rx="2"/><rect x="9" y="2" width="6" height="4" rx="1"/><path d="m9 13 2 2 4-4"/>',
  spark: '<path d="M12 2 9.3 9.3 2 12l7.3 2.7L12 22l2.7-7.3L22 12l-7.3-2.7L12 2Z"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  upRight: '<path d="M7 17 17 7M7 7h10v10"/>',
  file: '<path d="M6 3h8l4 4v14H6zM14 3v5h4m-9 5h6m-6 4h4"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4.5 4.5"/>',
  building: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M9 7h1m4 0h1m-6 4h1m4 0h1m-6 4h1m4 0h1m-4 6v-3h2v3"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 4 9 5 9-5"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>',
  save: '<path d="M6 4h10l3 3v13H5V4zm3 0v5h6V4m-7 16v-6h8v6"/>',
  info: '<circle cx="12" cy="12" r="8"/><path d="M12 11v5m0-8h.01"/>',
  import: '<path d="M12 15V3m-4 4 4-4 4 4m-12 7v6h16v-6"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  user: '<circle cx="12" cy="8" r="3"/><path d="M5 20a7 7 0 0 1 14 0"/>',
};

export function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shapes[name] ?? ''}</svg>`;
}

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escape(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => entities[character]);
}

export function safeUrl(value) {
  if (!value) return '';
  try {
    const url = new URL(value, window.location.origin);
    return ['http:', 'https:'].includes(url.protocol) ? escape(url.href) : '';
  } catch {
    return '';
  }
}

export const metrics = {
  P: '披露利润总额',
  S_nr: '非经常性政府补助',
  C: '内部研发资本化新增',
  A: '自行开发资产本期摊销',
  S_pl: '本期计入损益政府补助',
  E: '费用化研发投入',
  R: '营业收入',
};
export const formulaMetrics = ['P', 'S_nr', 'C', 'A'];
export const formulaMarkup = '<code>P* = P − S<sub>nr</sub> − C + A</code>';
export const documentKinds = {
  'annual-report': '年度报告',
  'inquiry-response': '问询回复',
  correction: '更正披露',
  standard: '准则',
};

const statuses = {
  known: ['已采用', 'green'],
  missing: ['待补证', 'amber'],
  partial: ['部分披露', 'amber'],
  conflict: ['存在冲突', 'red'],
  unreadable: ['待核验', 'amber'],
  pending: ['待复核', 'amber'],
  accepted: ['已批准', 'green'],
  rejected: ['已驳回', 'red'],
  'needs-evidence': ['待补证', 'amber'],
};

export function statusTag(status) {
  const [label, tone] = statuses[status] ?? ['待核验', 'amber'];
  return `<span class="tag ${tone}"><span class="dot"></span>${label}</span>`;
}

export function displayDate(value) {
  return String(value ?? '').slice(0, 10);
}

export function displayPeriod(period) {
  return /^\d{4}$/.test(period) ? `${period} 年度` : period;
}

function groupDigits(integer) {
  return integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatMoney(value, unit = '元', compact = false) {
  if (value == null || value === '') return { number: '—', unit: '' };
  const raw = String(value);
  if (compact && unit === '元' && /^-?\d+(\.\d+)?$/.test(raw)) {
    const isNegative = raw.startsWith('-');
    const [integer, fraction = ''] = (isNegative ? raw.slice(1) : raw).split('.');
    if (BigInt(integer) >= 10000n) {
      const cents = BigInt(integer) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2));
      const rounded = (cents + 5000n) / 10000n;
      const scaledInteger = groupDigits(String(rounded / 100n));
      const scaledDecimal = String(rounded % 100n).padStart(2, '0');
      return { number: `${isNegative ? '−' : ''}${scaledInteger}.${scaledDecimal}`, unit: '万元' };
    }
  }
  const [integer, fraction] = raw.replace(/^-/, '−').split('.');
  return { number: groupDigits(integer) + (fraction ? `.${fraction}` : ''), unit };
}

export function amount(value, unit = '元', compact = false) {
  const formatted = formatMoney(value, unit, compact);
  const signClass = String(value ?? '').startsWith('-') ? ' negative' : '';
  return `<span class="amount numeral${signClass}">${escape(formatted.number)}${formatted.unit ? `<small>${escape(formatted.unit)}</small>` : ''}</span>`;
}

export function resultValue(result) {
  if (result.adjustedProfit != null) return { value: result.adjustedProfit, label: '税前利润情景', full: true };
  if (result.knownSubtotal != null) return { value: result.knownSubtotal, label: '已知税前小计', full: false };
  return { value: null, label: '税前利润情景', full: false };
}

export function itemName(metric) {
  return metrics[metric] ?? metric;
}

export function evidenceButton(id, label = '查看证据') {
  return `<button type="button" class="button small" data-evidence="${escape(id)}">${icon('file')}${escape(label)}</button>`;
}

export function evidenceLinks(ids = []) {
  return ids.map((id, index) => evidenceButton(id, ids.length === 1 ? '查看证据' : `证据 ${index + 1}`)).join('');
}

export function externalLink(url, label, className = 'button small') {
  const href = safeUrl(url);
  return href ? `<a class="${className}" href="${href}" target="_blank" rel="noopener noreferrer">${escape(label)}${icon('upRight')}</a>` : '';
}

export function empty(message, action = '') {
  return `<div class="empty"><div><p>${escape(message)}</p>${action}</div></div>`;
}
