'use strict';

const { resolveSeedDatabase } = require('./seed-database');
const { openCohortDatabase } = require('./cohort-database');
const { bmsCollectionSize, privateBmsTargets } = require('./bms-acquisitions');

const pageSize = 24;
const agreement = "label LIKE 'Agreement wording · %'";
const sortOrders = {
  recent: 'd.announced DESC, d.target, d.id',
  earliest: 'd.announced ASC, d.target, d.id',
  target: 'd.target COLLATE NOCASE, d.announced DESC, d.id',
};
const reviewConditions = {
  agreement: 'f.readings > 0',
  chronology: 'f.events > 0',
  document: 'a.deal_id IS NOT NULL',
  conflict: 'f.conflicts > 0',
  corroborated: 'f.corroborated > 0',
  supplemented: 'f.supplemented > 0',
};

const companySuffixes = new Set(['inc', 'incorporated', 'corp', 'corporation', 'co', 'company', 'limited', 'ltd', 'llc', 'plc', 'sa', 'ag', 'se', 'and', 'the', 'of']);

function companyWords(text) {
  return String(text || '').normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function companySearch(query) {
  const literal = query.toLowerCase();
  const words = companyWords(query);
  return (target, buyer, id) => {
    const parties = [target || '', buyer || ''];
    if ([...parties,id || ''].some(text => text.toLowerCase().includes(literal))) return 1;
    if (!words) return 0;
    const normalized = parties.map(companyWords);
    if (normalized.some(text => text.includes(words))) return 1;
    if (words.length < 2 || words.includes(' ')) return 0;
    return Number(normalized.some(text => text.split(' ').filter(part => !companySuffixes.has(part)).map(part => part[0]).join('') === words));
  };
}

// Supplemental matches are navigation suggestions; they never enter SQL counts or benchmarks.
function supplementalMatches({ buyer, q, year }) {
  const acquirer = 'Bristol-Myers Squibb Company';
  if (buyer && buyer !== acquirer) return null;
  const matches = q && companyWords(q).length >= 2 ? companySearch(q) : null;
  if ((!q && buyer === acquirer) || (matches && matches('', acquirer, ''))) {
    return { size: bmsCollectionSize, privateCount: privateBmsTargets().length, targets: [] };
  }
  if (!matches) return null;
  const targets = privateBmsTargets().filter(row =>
    matches(row.target, '', '') && (!year || row.announced.slice(0,4) === year));
  return targets.length ? { targets } : null;
}

function readDirectory(filename, query = {}) {
  const db = openCohortDatabase(filename);
  try {
    const filters = Object.fromEntries(['q','buyer','year','status','review','sort'].map(key =>
      [key, typeof query[key] === 'string' ? query[key].trim().slice(0, 1000) : '']));
    if (!Object.hasOwn(sortOrders, filters.sort)) filters.sort = 'recent';
    if (!Object.hasOwn(reviewConditions, filters.review)) filters.review = '';
    const hasAgreements = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='research_agreements'").get());
    const agreements = hasAgreements
      ? 'SELECT DISTINCT deal_id FROM research_agreements'
      : 'SELECT NULL AS deal_id WHERE 0';
    const conditions = [], bindings = [];
    if (filters.q) {
      db.function('matches_company', { deterministic: true }, companySearch(filters.q));
      conditions.push('matches_company(d.target, d.buyer, d.id) = 1');
    }
    for (const [key, expression] of [['buyer', 'd.buyer'], ['year', 'substr(d.announced, 1, 4)'], ['status', 'd.status']]) {
      if (filters[key]) {
        conditions.push(expression + ' = ?');
        bindings.push(filters[key]);
      }
    }
    if (filters.review) conditions.push(reviewConditions[filters.review]);
    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
    const factSummary = `WITH summary AS (SELECT deal_id, count(*) AS fields,
          count(*) FILTER (WHERE ${agreement}) AS readings,
          count(*) FILTER (WHERE category = 'Process chronology') AS events,
          count(*) FILTER (WHERE status = 'conflict') AS conflicts,
          count(*) FILTER (WHERE status = 'corroborated') AS corroborated,
          count(*) FILTER (WHERE status = 'supplemented') AS supplemented,
          max(CASE WHEN label = 'Equity value ($M)' AND source_id = 'workbook' AND status != 'conflict' THEN value END) AS equity,
          max(CASE WHEN label = 'Equity value ($M)' AND status = 'conflict' THEN 1 ELSE 0 END) AS equityConflict
        FROM facts GROUP BY deal_id)`;
    const from = `FROM deals d LEFT JOIN summary f ON f.deal_id = d.id
      LEFT JOIN (${agreements}) a ON a.deal_id = d.id`;
    const count = db.prepare(`${factSummary} SELECT count(*) AS total ${from} ${where}`).get(...bindings).total;
    const page = Math.max(1, Math.min(Math.ceil(count / pageSize), Number.parseInt(query.page, 10) || 1));
    const rows = db.prepare(`${factSummary} SELECT d.id, d.target, d.buyer, d.announced, d.status,
      f.equity, f.equityConflict, f.readings, f.conflicts ${from} ${where}
      ORDER BY ${sortOrders[filters.sort]} LIMIT ? OFFSET ?`).all(...bindings, pageSize, (page - 1) * pageSize);
    const stats = db.prepare(`${factSummary} SELECT count(*) AS deals, min(d.announced) AS firstAnnounced, max(d.announced) AS lastAnnounced, coalesce(sum(f.fields),0) AS fields,
        coalesce(sum(f.readings),0) AS readings, count(*) FILTER(WHERE f.readings > 0) AS agreements,
        coalesce(sum(f.events),0) AS events, count(*) FILTER(WHERE f.events > 0) AS chronologies,
        count(a.deal_id) AS documents, coalesce(sum(f.conflicts),0) AS conflicts ${from}`).get();
    const years = db.prepare("SELECT substr(announced,1,4) AS year, count(*) AS count FROM deals WHERE substr(announced,1,4) GLOB '[0-9][0-9][0-9][0-9]' GROUP BY year ORDER BY year").all();
    const buyers = db.prepare("SELECT DISTINCT buyer FROM deals WHERE buyer != '' ORDER BY buyer COLLATE NOCASE").all().map(row => row.buyer);
    const statuses = db.prepare("SELECT DISTINCT status FROM deals WHERE status != '' ORDER BY status").all().map(row => row.status);
    const featured = db.prepare(`${factSummary} SELECT d.id, d.target, d.buyer, f.readings, f.events, a.deal_id AS document ${from}
      WHERE f.readings > 0 ORDER BY f.readings DESC, f.events DESC, d.announced DESC, d.id LIMIT 1`).get() || null;
    // The chart cites the workbook's own export attribution, independently of active directory filters.
    const hasSourceSheet = db.prepare("SELECT 1 FROM sqlite_master WHERE name='source_rows' AND type='table'").get();
    const sourceLine = hasSourceSheet && db.prepare(`SELECT json_extract(cells,'$[1]') AS text FROM source_rows
      WHERE sheet='README' AND json_extract(cells,'$[0]')='Sources' ORDER BY row_number LIMIT 1`).get()?.text;
    const chartSource = sourceLine?.match(/^Source:\s*([^()]+?)\s*\(/i)?.[1]?.trim() || null;
    return { chartSource, filters, count, page, pageSize, rows, stats, years, buyers, statuses, featured, supplemental: supplementalMatches(filters) };
  } finally {
    db.close();
  }
}

async function getInitialDirectory(query) {
  try {
    return readDirectory(await resolveSeedDatabase(), query);
  } catch {
    return null;
  }
}

module.exports = { readDirectory, getInitialDirectory };
