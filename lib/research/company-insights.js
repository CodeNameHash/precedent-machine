'use strict';

// What a buyer's deals have in common, and where they sit against the other
// deals in the library. Every figure is read from the deal records' own facts;
// nothing is inferred beyond the two readings named in the measures below.
const { openCohortDatabase } = require('./cohort-database');

const percent = value => /^[-+]?\d+(\.\d+)?%$/.test(value) ? Number(value.slice(0, -1)) : null;
const number = value => /^[-+]?\d+(\.\d+)?$/.test(value) ? Number(value) : null;
const yesNo = value => value === 'Yes' ? true : value === 'No' ? false : null;
const field = (label, read) => fields => Object.hasOwn(fields, label) ? read(fields[label]) : null;
const firstField = (labels, read) => fields => {
  const label = labels.find(name => Object.hasOwn(fields, name));
  return label ? read(fields[label]) : null;
};

// kind 'share': read returns true, false or null (not recorded).
// kind 'median': read returns a number or null.
const MEASURES = [
  { key: 'premium', group: 'Price', label: 'Premium to unaffected price', kind: 'median', unit: '%',
    read: field('Premium to unaffected price', percent) },
  { key: 'cvr', group: 'Price', label: 'CVR in the consideration', kind: 'share', read: field('CVR', yesNo) },
  { key: 'allCash', group: 'Price', label: 'All-cash consideration', kind: 'share',
    read: field('Cash (% of consideration)', value => percent(value) === null ? null : percent(value) === 100) },
  { key: 'tender', group: 'Structure and timing', label: 'Tender offer', kind: 'share',
    read: field('Structure', value => value === 'Tender offer' ? true : value === 'One-step merger' ? false : null) },
  { key: 'signToClose', group: 'Structure and timing', label: 'Signing to closing', kind: 'median', unit: 'days',
    read: field('Signing to closing (days)', number) },
  { key: 'regulatory', group: 'Structure and timing', label: 'Announcement to regulatory approval', kind: 'median', unit: 'days',
    read: field('Announcement to regulatory approval (days)', number) },
  { key: 'breakFee', group: 'Deal protection', label: 'Target break fee, share of equity value', kind: 'median', unit: '%',
    read: field('Break fee (% of equity value)', percent) },
  // The export leaves the reverse fee blank where the agreement has none, so a
  // deal with its other economics recorded and no reverse fee is read as none.
  { key: 'reverseFee', group: 'Deal protection', label: 'Reverse termination fee', kind: 'share',
    read: fields => Object.hasOwn(fields, 'Reverse fee (% of equity value)') || Object.hasOwn(fields, 'Reverse fee ($M)') ? true
      : Object.hasOwn(fields, 'Cash (% of consideration)') ? false : null },
  { key: 'reverseFeeSize', group: 'Deal protection', label: 'Reverse fee where there is one, share of equity value', kind: 'median', unit: '%',
    read: field('Reverse fee (% of equity value)', percent) },
  { key: 'matchInitial', group: 'Deal protection', label: 'Initial match period', kind: 'median', unit: 'days',
    read: field('Initial match period (days)', number) },
  { key: 'matchLater', group: 'Deal protection', label: 'Later match period', kind: 'median', unit: 'days',
    read: field('Later match period (days)', number) },
  { key: 'intervening', group: 'Deal protection', label: 'Intervening-event recommendation change', kind: 'share',
    read: field('Intervening event', yesNo) },
  { key: 'voting', group: 'Deal protection', label: 'Voting or support agreements', kind: 'share',
    read: field('Voting agreement', yesNo) },
  // A carve-out with carve-backs is still a carve-out.
  { key: 'maeTrial', group: 'Deal protection', label: 'MAE carve-out for trial results or FDA actions', kind: 'share',
    read: firstField(['MAE carve-out for trial results or FDA actions', 'MAE: trial results or FDA actions carved out'],
      value => /^Yes\b/.test(value) ? true : value === 'No' ? false : null) },
  { key: 'contested', group: 'Sale process', label: 'More than one party in the process', kind: 'share',
    read: field('Process before signing', value => value === 'Contested' ? true : value === 'One-on-one' ? false : null) },
  { key: 'firstMover', group: 'Sale process', label: 'Buyer was the first party to approach', kind: 'share',
    read: field('First party to approach won', yesNo) },
  { key: 'exclusivity', group: 'Sale process', label: 'Exclusivity before signing', kind: 'share',
    read: field('Exclusivity granted', yesNo) },
  { key: 'standstill', group: 'Sale process', label: 'Standstill in the confidentiality agreement', kind: 'share',
    read: field('Standstill in NDA', yesNo) },
  { key: 'bids', group: 'Sale process', label: 'Bids before signing', kind: 'median', unit: 'bids',
    read: field('Buyer bids before signing', number) },
  { key: 'bump', group: 'Sale process', label: 'First bid to signed price', kind: 'median', unit: '%',
    read: field('First bid to signed price', percent) },
];

const MIN_DEALS = 3;        // fewer than this and nothing is called a departure
const SHARE_GAP = 20;       // percentage points
const ADVISER_ROLES = [
  { key: 'buyerCounsel', label: 'Buyer counsel', fact: 'Buyer counsel' },
  { key: 'buyerBank', label: 'Buyer financial adviser', fact: 'Buyer bank' },
  { key: 'targetCounsel', label: 'Target counsel across the table', fact: 'Target counsel' },
  { key: 'targetBank', label: 'Target financial adviser across the table', fact: 'Target bank' },
];

function quantile(sorted, q) {
  if (!sorted.length) return null;
  const position = (sorted.length - 1) * q, low = Math.floor(position), high = Math.ceil(position);
  return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
}

function summarise(measure, deals) {
  const values = deals.map(deal => ({ deal, value: measure.read(deal.fields) })).filter(row => row.value !== null);
  if (measure.kind === 'share') {
    const count = values.filter(row => row.value).length;
    return { n: values.length, count, value: values.length ? count / values.length * 100 : null, values };
  }
  const sorted = values.map(row => row.value).sort((a, b) => a - b);
  return { n: sorted.length, value: quantile(sorted, .5), q1: quantile(sorted, .25), q3: quantile(sorted, .75), values };
}

function compare(measure, own, market) {
  const company = summarise(measure, own), others = summarise(measure, market);
  if (!company.n) return null;
  let departure = null;
  if (company.n >= MIN_DEALS && others.n >= MIN_DEALS) {
    if (measure.kind === 'share') {
      if (Math.abs(company.value - others.value) >= SHARE_GAP) departure = company.value > others.value ? 'more' : 'less';
    } else if (company.value > others.q3) departure = 'higher';
    else if (company.value < others.q1) departure = 'lower';
  }
  // Name the deals that break the buyer's own pattern when there are few of them.
  let exceptions = [];
  if (measure.kind === 'share' && company.n >= MIN_DEALS) {
    const minority = company.count * 2 > company.n ? false : company.count * 2 < company.n ? true : null;
    const rows = minority === null ? [] : company.values.filter(row => row.value === minority);
    if (rows.length > 0 && rows.length <= 3) exceptions = rows.map(row => ({ id: row.deal.id, target: row.deal.target, value: minority }));
  }
  const { values: _own, ...companyStats } = company;
  const { values: _market, count: _count, ...marketStats } = others;
  return { key: measure.key, group: measure.group, label: measure.label, kind: measure.kind, unit: measure.unit || null,
    company: companyStats, market: { ...marketStats, ...(measure.kind === 'share' ? { count: others.count } : {}) },
    departure, exceptions };
}

function loadFields(db) {
  const deals = db.prepare('SELECT id,target,buyer,announced,status FROM deals ORDER BY announced DESC,target,id').all()
    .map(deal => ({ ...deal, fields: {} }));
  const byId = new Map(deals.map(deal => [deal.id, deal]));
  // The workbook is the record; independent research and the backup export
  // only fill a field the workbook leaves empty. A conflicting field is not read.
  const facts = db.prepare(`SELECT deal_id,label,value,status FROM facts
    ORDER BY CASE source_id WHEN 'workbook' THEN 0 WHEN 'independent' THEN 1 ELSE 2 END,id`).all();
  const conflicted = new Set();
  for (const fact of facts) {
    const deal = byId.get(fact.deal_id);
    if (!deal) continue;
    const mark = fact.deal_id + '\n' + fact.label;
    if (fact.status === 'conflict') { conflicted.add(mark); delete deal.fields[fact.label]; continue; }
    if (conflicted.has(mark) || Object.hasOwn(deal.fields, fact.label)) continue;
    deal.fields[fact.label] = String(fact.value ?? '').trim();
  }
  return deals;
}

function advisers(own) {
  return ADVISER_ROLES.map(role => {
    const counts = new Map();
    let recorded = 0;
    for (const deal of own) {
      const names = [...new Set(String(deal.fields[role.fact] || '').split(/;|\n/).map(name => name.trim()).filter(Boolean))];
      if (names.length) recorded += 1;
      for (const name of names) counts.set(name, (counts.get(name) || 0) + 1);
    }
    const firms = [...counts].map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    return { key: role.key, label: role.label, recorded, firms: firms.slice(0, 5), more: Math.max(0, firms.length - 5) };
  }).filter(role => role.recorded);
}

function dealRow(deal, key, agreements) {
  const fields = deal.fields, read = (label, parse) => Object.hasOwn(fields, label) ? parse(fields[label]) : null;
  return { id: deal.id, key, target: deal.target, announced: deal.announced || null, status: deal.status || null,
    href: '/research/seed?' + new URLSearchParams({ deal: deal.id }),
    equity: read('Equity value ($M)', number), consideration: fields.Consideration || null,
    premium: read('Premium to unaffected price', percent), structure: fields.Structure || null,
    cvr: read('CVR', yesNo), breakFee: read('Break fee (% of equity value)', percent),
    signToClose: read('Signing to closing (days)', number), agreement: agreements.has(deal.id) };
}

// buyerDeals: [{ id, key }] the deal records in which the company is the
// buyer, id being the deal record's and key the company page's anchor.
function buildCompanyInsights(filename, buyerDeals) {
  if (!buyerDeals.length) return null;
  const db = openCohortDatabase(filename);
  try {
    const deals = loadFields(db);
    const keys = new Map(buyerDeals.map(row => [row.id, row.key]));
    const own = deals.filter(deal => keys.has(deal.id));
    if (!own.length) return null;
    const market = deals.filter(deal => !keys.has(deal.id));
    const hasAgreements = db.prepare("SELECT 1 FROM sqlite_temp_master WHERE type='view' AND name='research_agreements'").get();
    const agreements = new Set(hasAgreements ? db.prepare('SELECT deal_id FROM research_agreements').all().map(row => row.deal_id) : []);
    const rows = own.map(deal => dealRow(deal, keys.get(deal.id), agreements));
    const sized = rows.filter(row => row.equity !== null).sort((a, b) => b.equity - a.equity);
    const equities = sized.map(row => row.equity).sort((a, b) => a - b);
    const years = rows.map(row => row.announced?.slice(0, 4)).filter(Boolean).sort();
    const marketYears = deals.map(deal => deal.announced?.slice(0, 4)).filter(Boolean).sort();
    const byYear = [];
    if (years.length) for (let year = +marketYears[0]; year <= +marketYears.at(-1); year += 1) {
      const inYear = rows.filter(row => row.announced?.startsWith(String(year)));
      byYear.push({ year, count: inYear.length, equity: inYear.reduce((sum, row) => sum + (row.equity || 0), 0) });
    }
    const status = name => rows.filter(row => row.status === name).length;
    return {
      summary: { deals: rows.length, completed: status('Completed'), pending: status('Pending'), withdrawn: status('Withdrawn'),
        totalEquity: equities.length ? equities.reduce((sum, value) => sum + value, 0) : null,
        medianEquity: quantile(equities, .5), largest: sized[0] ? { target: sized[0].target, equity: sized[0].equity, href: sized[0].href } : null,
        firstYear: years[0] || null, lastYear: years.at(-1) || null, agreements: rows.filter(row => row.agreement).length },
      market: { deals: market.length, firstYear: marketYears[0] || null, lastYear: marketYears.at(-1) || null },
      comparisons: MEASURES.map(measure => compare(measure, own, market)).filter(Boolean)
        .map(row => ({ ...row, exceptions: row.exceptions.map(item => ({ ...item, href: '/research/seed?' + new URLSearchParams({ deal: item.id }) })) })),
      advisers: advisers(own), byYear, deals: rows,
    };
  } finally { db.close(); }
}

module.exports = { buildCompanyInsights, MEASURES, MIN_DEALS, SHARE_GAP };
