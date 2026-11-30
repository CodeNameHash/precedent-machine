'use strict';

const { openCohortDatabase } = require('./cohort-database');

const PAGE_SIZE = 30;
const names = {
  workbook: 'Workbook',
  backup: 'Database backup',
  independent: 'Independent research',
};

function paged(db, from, conditions, bindings, columns, order, requestedPage) {
  const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
  const total = db.prepare('SELECT COUNT(*) AS count ' + from + where).get(...bindings).count;
  const page = Math.min(Math.max(1, Number.parseInt(requestedPage, 10) || 1), Math.max(1, Math.ceil(total / PAGE_SIZE)));
  const rows = db.prepare('SELECT ' + columns + ' ' + from + where + ' ORDER BY ' + order + ' LIMIT ? OFFSET ?')
    .all(...bindings, PAGE_SIZE, (page - 1) * PAGE_SIZE);
  return { total, page, pageSize: PAGE_SIZE, rows };
}

// Evaluate the expensive literal text predicate once. Keep only identifiers
// for the match set and load complete records for the requested page.
function pageMatchingFacts(db, conditions, args, columns, order, requestedPage) {
  const matches = db.prepare('SELECT id FROM facts WHERE ' + conditions.join(' AND ') + ' ORDER BY ' + order).all(...args);
  const total = matches.length;
  const page = Math.min(Math.max(1, Number.parseInt(requestedPage, 10) || 1), Math.max(1, Math.ceil(total / PAGE_SIZE)));
  const ids = matches.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(row => row.id);
  const rows = ids.length ? db.prepare(
    'SELECT ' + columns + ' FROM facts WHERE id IN (' + ids.map(() => '?').join(',') + ') ORDER BY ' + order
  ).all(...ids) : [];
  return { total, page, pageSize: PAGE_SIZE, rows };
}

function eqFilter(column, value, conditions, args) {
  if (!value) return;
  conditions.push(column + ' = ?');
  args.push(value);
}

// Literal substring search keeps punctuation and wildcard characters in data.
function textFilter(columns, text, conditions, args) {
  if (!text) return;
  conditions.push('(' + columns.map(column => 'instr(lower(' + column + '),lower(?)) > 0').join(' OR ') + ')');
  args.push(...columns.map(() => text));
}

function listDeals(db, query) {
  const conditions = [], args = [];
  textFilter(['target', 'buyer', 'id'], query.q, conditions, args);
  eqFilter('status', query.status, conditions, args);
  if (query.review) {
    conditions.push('EXISTS(SELECT 1 FROM facts WHERE deal_id=deals.id AND status=?)');
    args.push(query.review);
  }
  const result = paged(db, 'FROM deals', conditions, args, 'id,target,buyer,announced,status', 'announced DESC,target,id', query.page);
  const counts = db.prepare(`SELECT count(*) AS factCount,
    count(*) FILTER(WHERE status='corroborated') AS corroborated,
    count(*) FILTER(WHERE status='conflict') AS conflict,
    count(*) FILTER(WHERE status='supplemented') AS supplemented FROM facts WHERE deal_id=?`);
  result.rows = result.rows.map(row => ({ ...row, ...counts.get(row.id) }));
  result.statuses = db.prepare('SELECT DISTINCT status FROM deals ORDER BY status').all().map(row => row.status);
  return result;
}

function listFacts(db, query) {
  const conditions = [], args = [];
  eqFilter('deal_id', query.deal, conditions, args);
  eqFilter('label', query.field, conditions, args);
  eqFilter('id', query.fact, conditions, args);
  const evidenceSchema = query.q || query.evidence === 'quoted'
    ? db.prepare('PRAGMA table_info(evidence)').all().map(column => column.name) : [];
  if (query.q) {
    const contains = column => 'instr(lower(' + column + '),lower(?)) > 0';
    const factColumns = ['label','value','origin','category','location','definition'];
    const evidenceColumns = ['label','value','location','url','quote','note'].filter(name => evidenceSchema.includes(name));
    conditions.push('(' + [
      ...factColumns.map(contains),
      'deal_id IN (SELECT id FROM deals WHERE ' + ['target','buyer'].map(contains).join(' OR ') + ')',
      'id IN (SELECT fact_id FROM evidence WHERE ' + evidenceColumns.map(contains).join(' OR ') + ')',
    ].join(' OR ') + ')');
    args.push(...Array(factColumns.length + 2 + evidenceColumns.length).fill(query.q));
  }
  if (query.evidence === 'independent' || query.evidence === 'supplied') {
    conditions.push('id IN (SELECT fact_id FROM evidence WHERE kind=?)');
    args.push(query.evidence);
  } else if (query.evidence === 'quoted') {
    conditions.push(evidenceSchema.includes('quote') ? "id IN (SELECT fact_id FROM evidence WHERE quote != '')" : '0');
  }
  eqFilter('status', query.status, conditions, args);
  eqFilter('category', query.category, conditions, args);
  eqFilter('source_id', query.source, conditions, args);
  const scope = query.deal ? ' WHERE deal_id=?' : '';
  const scopeArgs = query.deal ? [query.deal] : [];
  const columns = `id,deal_id AS deal,(SELECT target FROM deals WHERE id=deal_id) AS target,
     (SELECT buyer FROM deals WHERE id=deal_id) AS buyer,label,value,source_id AS sourceId,
     origin,location,definition,status,category`;
  const order = "CASE status WHEN 'conflict' THEN 0 WHEN 'supplemented' THEN 1 WHEN 'corroborated' THEN 2 ELSE 3 END,id";
  const result = query.q
    ? pageMatchingFacts(db, conditions, args, columns, order, query.page)
    : paged(db, 'FROM facts', conditions, args, columns, order, query.page);
  const evidence = db.prepare('SELECT * FROM evidence WHERE fact_id=? ORDER BY id');
  const files = Object.fromEntries(db.prepare('SELECT id,name FROM files').all().map(row => [row.id,row.name]));
  const citationsByDeal = new Map();
  result.rows = result.rows.map(row => {
    const citations = evidence.all(row.id);
    if (!citationsByDeal.has(row.deal)) citationsByDeal.set(row.deal,[]);
    citationsByDeal.get(row.deal).push(...citations);
    return { ...row, sourceName: files[row.sourceId] || names[row.sourceId], evidence: citations };
  });
  for (const [id,citations] of citationsByDeal) {
    if (!citations.some(item => item.quote)) continue;
    require('./seed-deal').attachClauseOffsets(db,{id},citations);
    for (const citation of citations) {
      if (citation.clauseOffset != null) citation.agreementAt = citation.clauseOffset;
    }
  }
  result.sources = db.prepare('SELECT DISTINCT source_id AS id FROM facts' + scope + ' ORDER BY source_id').all(...scopeArgs)
    .map(row => ({ id: row.id, name: names[row.id] }));
  result.categories = db.prepare('SELECT DISTINCT category FROM facts' + scope + ' ORDER BY category').all(...scopeArgs)
    .map(row => row.category);
  const deal = query.deal && db.prepare('SELECT id,target,buyer,announced,status,links FROM deals WHERE id=?').get(query.deal);
  result.deal = deal ? { ...deal, links: JSON.parse(deal.links) } : null;
  return result;
}

function search(filename, query) {
  // Node 22.13+ provides the built-in SQLite reader. Loaded on first use so
  // a deployment without a private database can still serve its other routes.
  const db = openCohortDatabase(filename);
  try {
    if (query.view === 'detail') return require('./seed-deal').readSeedDeal(db, query.deal);
    return query.view === 'deals' ? listDeals(db, query) : listFacts(db, query);
  } finally {
    db.close();
  }
}

module.exports = { search };
