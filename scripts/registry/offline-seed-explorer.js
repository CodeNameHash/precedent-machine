'use strict';

// Embedded by export-seed-explorer.py. Every source value is rendered as text.
const data = JSON.parse(document.getElementById('seed').textContent);
document.getElementById('seed').remove();
const statuses = { reported: 'Reported', corroborated: 'Corroborated', conflict: 'Conflicting values', supplemented: 'Supplemented' };
const deals = new Map(data.deals.map(deal => [deal.id, deal]));
const evidence = new Map();
for (const item of data.evidence) {
  if (!evidence.has(item.fact_id)) evidence.set(item.fact_id, []);
  evidence.get(item.fact_id).push(item);
}
const totals = new Map(data.deals.map(deal => [deal.id, { fields: 0, reported: 0, corroborated: 0, conflict: 0, supplemented: 0 }]));
for (const field of data.facts) {
  const count = totals.get(field.deal_id);
  count.fields += 1;
  count[field.status] += 1;
}
const views = { deals: 'Deals', compare: 'Compare terms', fields: 'All fields', advisers: 'Adviser roles', fees: 'Fees', premia: 'Premia', discrepancies: 'Discrepancies' };
const comparisonDeals = new Map(data.deals.map(deal => [deal.id, { ...deal, fields: {} }]));
for (const field of data.facts) {
  if (!comparison.comparisonLabels.includes(field.label)) continue;
  const fields = comparisonDeals.get(field.deal_id).fields;
  if (field.source_id === 'workbook' || (field.status === 'supplemented' && !fields[field.label])) {
    fields[field.label] = field;
  }
}
const fieldMatch = {
  fields: () => true,
  advisers: row => row.category === 'Advisers' || comparison.advisorLabels.includes(row.label),
  fees: row => /\bfees?\b/i.test(row.label),
  premia: row => /\bpremium\b/i.test(row.label) && !/lost.premium damages/i.test(row.label),
  discrepancies: row => row.status === 'conflict',
};
const rank = { conflict: 0, supplemented: 1, corroborated: 2, reported: 3 };
data.facts.sort((a, b) => rank[a.status] - rank[b.status] || a.id - b.id);
const byId = id => document.getElementById(id);
const pageSize = 30;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label, action, style) {
  const node = element('button', label, style);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function getState() {
  return Object.fromEntries(new URLSearchParams(location.hash.slice(1)));
}

function navigate(next) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(next)) if (value) params.set(key, value);
  const hash = params.toString();
  if (hash === location.hash.slice(1)) render();
  else location.hash = hash;
}

function selectFilter(state, key, label, entries, defaultValue = '') {
  const wrapper = element('label', label);
  const select = element('select');
  select.setAttribute('aria-label', label);
  const option = element('option', 'All');
  option.value = '';
  if (!defaultValue) select.append(option);
  for (const [id, name] of entries) {
    const choice = element('option', name);
    choice.value = id;
    select.append(choice);
  }
  select.value = state[key] || defaultValue;
  select.addEventListener('change', () => navigate({ ...state, q: byId('search').value.trim(), advisor: byId('advisor')?.value.trim(), [key]: select.value, page: '' }));
  wrapper.append(select);
  byId('selects').append(wrapper);
}

function dealLink(deal) {
  const link = element('a', deal.target || deal.id, 'textLink');
  link.href = '#' + new URLSearchParams({ deal: deal.id, view: 'fields' });
  return link;
}

function dealTable(rows) {
  const wrap = element('div', null, 'tableWrap');
  const table = element('table', null, 'table');
  const header = table.createTHead().insertRow();
  for (const name of ['Deal', 'Announced', 'Deal status', 'Fields', 'Corroborated', 'Conflicts', 'Supplemented']) {
    const cell = element('th', name);
    cell.scope = 'col';
    header.append(cell);
  }
  const body = table.createTBody();
  for (const deal of rows) {
    const tr = body.insertRow();
    const target = element('th');
    target.scope = 'row';
    target.append(dealLink(deal), element('span', deal.buyer, 'buyer'));
    tr.append(target);
    const count = totals.get(deal.id);
    for (const value of [deal.announced, deal.status, count.fields, count.corroborated, count.conflict, count.supplemented]) {
      tr.insertCell().textContent = value === '' || value == null ? '—' : String(value);
    }
  }
  wrap.append(table);
  return wrap;
}

function comparisonTable(rows, basis, roles) {
  const wrap = element('div', null, 'tableWrap');
  const table = element('table', null, 'table');
  const header = table.createTHead().insertRow();
  for (const label of ['Deal', 'Announced', basis, ...roles]) {
    const cell = element('th', label);
    cell.scope = 'col';
    header.append(cell);
  }
  const body = table.createTBody();
  for (const deal of rows) {
    const tr = body.insertRow();
    const name = element('th');
    name.scope = 'row';
    name.append(dealLink(deal), element('span', deal.buyer, 'buyer'));
    tr.append(name);
    tr.insertCell().textContent = deal.announced;
    for (const label of [basis, ...roles]) {
      const field = deal.fields[label];
      const cell = tr.insertCell();
      if (!field) { cell.textContent = '—'; continue; }
      const link = element('a', field.value);
      link.href = '#' + new URLSearchParams({ deal: deal.id, view: 'fields', q: label });
      cell.append(link);
      if (['conflict', 'supplemented'].includes(field.status)) cell.append(element('span', ' · ' + statuses[field.status], 'status'));
    }
  }
  wrap.append(table);
  return wrap;
}

function observation(row, showDeal) {
  const record = element('article', null, 'result');
  const header = element('div', null, 'recordHeader');
  header.append(element('h3', row.label), element('span', statuses[row.status] || row.status, row.status === 'conflict' ? 'conflict' : 'status'));
  if (showDeal) record.append(dealLink(deals.get(row.deal_id)));
  record.append(header, element('span', row.category, 'category'), element('p', row.value, 'value'));
  const origin = [data.sources[row.source_id] || row.source_id, row.location, row.origin].filter(Boolean).join(' · ');
  record.append(element('p', origin, 'location'));
  const references = evidence.get(row.id) || [];
  if (references.length || row.definition) {
    const details = element('details', null, 'details');
    details.open = row.status === 'conflict';
    details.append(element('summary', references.length ? 'Evidence' : 'Field definition'));
    if (row.definition) details.append(element('p', row.definition));
    if (references.length) {
      const list = element('ul');
      for (const item of references) {
        const entry = element('li');
        entry.append(element('strong', item.kind === 'independent' ? 'Independent source' : 'Supplied source', 'evidenceKind'));
        entry.append(element('span', [item.label, item.location].filter(Boolean).join(' · ')));
        if (item.value) entry.append(element('p', item.value, 'sourceValue'));
        if (item.url) entry.append(element('code', item.url, 'reference'));
        list.append(entry);
      }
      details.append(list);
    }
    record.append(details);
  }
  return record;
}

function includesQuery(parts, needle) {
  return parts.some(value => String(value || '').toLowerCase().includes(needle));
}

function render() {
  const state = getState();
  const deal = deals.get(state.deal);
  const view = Object.hasOwn(views, state.view) ? state.view : deal ? 'fields' : 'deals';
  const directory = view === 'deals';
  const compare = view === 'compare';
  const selected = directory || compare ? null : deal;
  const title = selected ? selected.target : 'Precedent research';
  byId('title').textContent = title;
  document.title = title + ' · Private research';
  byId('header').replaceChildren();
  if (selected) {
    const home = element('a', 'All deals', 'back');
    home.href = '#view=deals';
    byId('header').append(home, element('p', [selected.buyer && 'Buyer · ' + selected.buyer, selected.announced, selected.status].filter(Boolean).join('   /   '), 'headerMeta'));
    for (const link of selected.links || []) byId('header').append(element('p', [link.label, link.url].filter(Boolean).join(' · '), 'reference'));
  } else {
    byId('header').append(element('p', data.deals.length.toLocaleString() + ' deals · ' + data.facts.length.toLocaleString() + ' research fields', 'headerMeta'));
  }
  byId('views').replaceChildren();
  for (const [id, name] of Object.entries(views)) {
    if (selected && (id === 'deals' || id === 'compare')) continue;
    const tab = button(name, () => navigate({ deal: selected?.id, view: id }));
    tab.setAttribute('aria-pressed', String(id === view));
    byId('views').append(tab);
  }
  const needle = (state.q || '').toLowerCase();
  byId('search').value = state.q || '';
  byId('selects').replaceChildren();
  const pairs = values => [...new Set(values.filter(Boolean))].sort().map(value => [value, value]);
  const basis = comparison.premiumLabels.includes(state.basis) ? state.basis : comparison.premiumLabels[0];
  const roles = comparison.advisorLabels.includes(state.role) ? [state.role] : comparison.advisorLabels;
  let rows, cohort;
  if (compare) {
    selectFilter(state, 'year', 'Announcement year', pairs(data.deals.map(row => row.announced?.slice(0, 4))).reverse());
    selectFilter(state, 'status', 'Deal status', pairs(data.deals.map(row => row.status)));
    selectFilter(state, 'basis', 'Premium benchmark', comparison.premiumLabels.map(label => [label, label]), basis);
    selectFilter(state, 'role', 'Adviser role', comparison.advisorLabels.map(label => [label, label]));
    const label = element('label', 'Adviser firm');
    const input = element('input');
    input.id = 'advisor';
    input.type = 'search';
    input.value = state.advisor || '';
    label.append(input);
    byId('selects').append(label);
    cohort = comparison.compareRows([...comparisonDeals.values()], { ...state, query: state.q, basis });
    rows = cohort.selected;
  } else if (directory) {
    selectFilter(state, 'status', 'Deal status', pairs(data.deals.map(row => row.status)));
    rows = data.deals.filter(row => (!state.status || row.status === state.status) && includesQuery([row.target, row.buyer, row.id], needle));
  } else {
    const scoped = data.facts.filter(row => (!selected || selected.id === row.deal_id) && fieldMatch[view](row));
    selectFilter(state, 'category', 'Category', pairs(scoped.map(row => row.category)));
    selectFilter(state, 'source', 'Source', [...new Set(scoped.map(row => row.source_id))].sort().map(id => [id, data.sources[id] || id]));
    if (view !== 'discrepancies') selectFilter(state, 'status', 'Evidence status', Object.entries(statuses));
    rows = scoped.filter(row => {
      if ((state.category && row.category !== state.category) || (state.source && row.source_id !== state.source) || (state.status && row.status !== state.status)) return false;
      if (!needle) return true;
      const owner = deals.get(row.deal_id);
      return includesQuery([owner.target, owner.buyer, row.label, row.value, row.origin, row.category, row.location], needle) ||
        (evidence.get(row.id) || []).some(item => includesQuery([item.label, item.value, item.url, item.location], needle));
    });
  }
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.max(1, Math.min(pages, parseInt(state.page, 10) || 1));
  const offset = (page - 1) * pageSize, visible = rows.slice(offset, offset + pageSize);
  const noun = directory || compare ? 'deals' : 'fields';
  byId('count').textContent = rows.length ? (offset + 1).toLocaleString() + '–' + (offset + visible.length).toLocaleString() + ' of ' + rows.length.toLocaleString() + ' ' + noun : 'No matching ' + noun;
  if (cohort) {
    const median = cohort.median == null ? 'unavailable' : cohort.median.toFixed(2) + '%';
    byId('count').append(' · Median ' + median + ' across ' + cohort.numericCount + ' numeric, undisputed values. Competing bids count separately.');
  }
  const results = byId('results');
  results.replaceChildren();
  if (visible.length && compare) results.append(comparisonTable(visible, basis, roles));
  else if (visible.length && directory) results.append(dealTable(visible));
  else for (const row of visible) results.append(observation(row, !selected));
  byId('pages').replaceChildren();
  if (pages > 1) {
    const prev = button('Previous', () => navigate({ ...state, page: page - 1 }), 'secondary');
    const next = button('Next', () => navigate({ ...state, page: page + 1 }), 'secondary');
    prev.disabled = page === 1; next.disabled = page === pages;
    byId('pages').append(prev, element('span', 'Page ' + page + ' of ' + pages), next);
  }
}

byId('filters').addEventListener('submit', event => {
  event.preventDefault();
  navigate({ ...getState(), q: byId('search').value.trim(), advisor: byId('advisor')?.value.trim(), page: '' });
});
byId('clear').addEventListener('click', () => {
  const state = getState();
  navigate({ view: state.view, deal: state.deal });
});
window.addEventListener('hashchange', render);
render();
