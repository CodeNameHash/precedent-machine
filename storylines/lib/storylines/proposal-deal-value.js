'use strict';

// A whole-deal value is only safe when the source says that the number is an
// aggregate figure. A per-share amount and a share count are not operands for
// this helper.
const consideration = term => !term?.label
  || /^(?:(?:initial|upfront) )?consideration$/i.test(term.label);
const textOf = term => [term?.prefix, term?.emphasis, term?.text].filter(Boolean)
  .join(' ').replace(/\s+/g, ' ').trim();
const MONEY = '(?:[$£€]\\s*)?\\d[\\d,]*(?:\\.\\d+)?(?:\\s*(?:billion|million|bn|m|b))?';
const QUALIFIER = '(?:(?:up to|approximately|approx\\.|at least|at most|no more than|no less than|at or above|at or below|more than|less than|over|under)\\s+)*';
const BASIS = '(?:aggregate(?:\\s+(?:consideration|value|purchase price|equity\\s+value|enterprise\\s+value|transaction\\s+value))?|total\\s+(?:consideration|equity\\s+value|enterprise\\s+value|transaction\\s+value|purchase price|deal value)|equity\\s+value|enterprise\\s+value|transaction\\s+value)';
const BASIS_BEFORE_AMOUNT = '(?:aggregate\\s+(?:consideration|value|purchase price|equity\\s+value|enterprise\\s+value|transaction\\s+value)|total\\s+(?:consideration|equity\\s+value|enterprise\\s+value|transaction\\s+value|purchase price|deal value)|equity\\s+value|enterprise\\s+value|transaction\\s+value)';
const UNSAFE = /(?:termination|fiduciary|regulatory|break|expense|adviser|advisory)\s+fee|\bfee\b|\b(?:CVRs?|contingent value rights?|milestone|royalt(?:y|ies))\b|\b(?:previous|prior|former|alternative|either|instead|replaced|replacement)\b/i;

function sourceUnits(value) {
  return Array.isArray(value?.source_units) ? [...new Set(value.source_units)].sort((a, b) => a - b) : [];
}
function exactSource(term, value) {
  const left = sourceUnits(term), right = sourceUnits(value);
  return left.length > 0 && right.length > 0 && left.length === right.length
    && left.every((unit, index) => unit === right[index]);
}
function boundTerm(term) {
  return sourceUnits(term).length > 0 && Array.isArray(term?.record_ids) && term.record_ids.length > 0;
}
function amountNumber(number, scale = '') {
  const value = Number(String(number).replace(/,/g, ''));
  const factor = /^(?:b|bn|billion)$/i.test(scale) ? 1e9
    : /^(?:m|million)$/i.test(scale) ? 1e6 : 1;
  return Number.isFinite(value) ? value * factor : null;
}
function numericToken(token) {
  const match = token.match(/(?:[$£€]\s*)?(\d[\d,]*(?:\.\d+)?)(?:\s*(billion|million|bn|m|b))?/i);
  return match ? amountNumber(match[1], match[2]) : null;
}
function currencyOf(token) {
  return token.match(/[$£€]/)?.[0] || null;
}
function qualifierOf(value) {
  const match = value.match(/^(up to\s+approximately|approximately|approx\.|up to|at least|at most|no more than|no less than|at or above|at or below|more than|less than|over|under)\b/i);
  if (!match) return /[$£€]\s*\d[\d,]*(?:\.\d+)?\s*(?:billion|million|bn|m|b)?\s*(?:[-–—]|to)\s*[$£€]?\s*\d/i.test(value)
    ? 'RANGE' : 'STATED';
  return ({APPROXIMATELY: 'APPROXIMATE', APPROX: 'APPROXIMATE', UP_TO_APPROXIMATELY: 'APPROXIMATE_UP_TO'}
    [match[1].toUpperCase().replace(/\./g, '').replace(/\s+/g, '_')]
    || match[1].toUpperCase().replace(/\./g, '').replace(/\s+/g, '_'));
}
function basisOf(value) {
  const phrase = value.match(/\b((?:(?:aggregate|total)\s+)?(?:equity|enterprise|transaction)\s+value)\b/i)?.[1]?.toLowerCase();
  if (/enterprise\s+value/i.test(value)) return { basis: 'ENTERPRISE_VALUE', label: phrase || 'enterprise value' };
  if (/equity\s+value/i.test(value)) return { basis: 'EQUITY_VALUE', label: phrase || 'equity value' };
  if (/transaction\s+value/i.test(value)) return { basis: 'TRANSACTION_VALUE', label: phrase || 'transaction value' };
  if (/total\s+consideration/i.test(value)) return { basis: 'AGGREGATE', label: 'total consideration' };
  if (/aggregate\s+consideration/i.test(value)) return { basis: 'AGGREGATE', label: 'aggregate consideration' };
  if (/aggregate\s+(?:value|purchase price)/i.test(value)) return { basis: 'AGGREGATE', label: 'aggregate' };
  if (/total\s+(?:purchase price|deal value)/i.test(value)) return { basis: 'AGGREGATE', label: 'total' };
  if (/\baggregate\b/i.test(value)) return { basis: 'AGGREGATE', label: 'aggregate' };
  return null;
}
function candidateFromMatch(match, full, index) {
  const raw = match[0].replace(/\s+/g, ' ').replace(/[\s,;:.]+$/, '').trim();
  const before = full.slice(Math.max(0, index - 100), index);
  const after = full.slice(index + match[0].length, index + match[0].length + 100);
  // Only the words immediately before this amount can qualify it as a fee,
  // CVR, or prior/alternative figure. Later text may state a separate CVR.
  const preceding = before.match(/(?:^|[.;])([^.;]*)$/)?.[1] || before;
  const amountReset = preceding.replace(/^.*[$£€]\s*\d[\d,]*(?:\.\d+)?(?:\s*(?:billion|million|bn|m|b))?/i, '');
  const context = `${preceding} ${raw}`;
  const basis = basisOf(raw);
  const componentAggregate = basis?.basis === 'AGGREGATE' && basis.label === 'aggregate'
    && /^\s+cash\b/i.test(after);
  if (!basis || UNSAFE.test(raw) || UNSAFE.test(amountReset)
    || componentAggregate
    || /^\s*(?:fee|CVRs?|contingent value rights?|contingent(?:\s+on)?|milestone|royalt(?:y|ies))\b/i.test(after)) return null;
  const money = raw.match(new RegExp(MONEY, 'i'))?.[0];
  if (!money) return null;
  const value = numericToken(money);
  if (value === null) return null;
  return { display: raw, amount: String(value), amountNumber: value, currency: currencyOf(money),
    qualifier: qualifierOf(raw), ...basis, index, context };
}
function explicitCandidates(full) {
  const rows = [];
  const patterns = [
    new RegExp(`${QUALIFIER}${MONEY}(?:\\s*(?:[-–—]|to)\\s*[$£€]?\\s*\\d[\\d,]*(?:\\.\\d+)?(?:\\s*(?:billion|million|bn|m|b))?)?\\s+${BASIS}`, 'gi'),
    new RegExp(`${BASIS_BEFORE_AMOUNT}\\s*(?:of|:|is|was|at)?\\s*${QUALIFIER}${MONEY}(?:\\s*(?:[-–—]|to)\\s*[$£€]?\\s*\\d[\\d,]*(?:\\.\\d+)?(?:\\s*(?:billion|million|bn|m|b))?)?`, 'gi')
  ];
  for (const pattern of patterns) for (const match of full.matchAll(pattern)) {
    const row = candidateFromMatch(match, full, match.index);
    if (row) rows.push(row);
  }
  return rows.filter((row, index, all) => all.findIndex(other => other.index === row.index
    && other.display.toLowerCase() === row.display.toLowerCase()) === index);
}
function typedSubject(value) {
  const text = typeof value?.text === 'string'
    ? value.text.replace(/^.*?\(aggregate\)\.\s*/i, '') : '';
  return [value?.subject, text, ...(value?.components || []).map(component => component.label)]
    .filter(value => typeof value === 'string').join(' ');
}
function typedIsWholeDeal(value) {
  const subject = typedSubject(value);
  const basis = basisOf(subject);
  return Boolean(basis) && !UNSAFE.test(subject)
    && !/\b(?:aggregate|total)\s+(?:closing\s+)?cash\b/i.test(subject)
    && !/\b(?:contingent|milestone|royalt(?:y|ies))\b/i.test(subject);
}
function typedMatches(candidate, value) {
  if (value.amount_basis !== 'AGGREGATE' || value.origin !== 'SOURCE_REPORTED' || !exactSource(candidate.term, value)) return false;
  if (candidate.currency && value.currency && candidate.currency !== value.currency) return false;
  return Number(value.amount) === candidate.amountNumber;
}
function typedDisplay(value, basis) {
  const stated = [value?.display, value?.text].find(candidate => typeof candidate === 'string'
    && /[$£€]\s*\d[\d,.]*(?:\s*(?:billion|million|bn|m|b))?/i.test(candidate)
    && basisOf(candidate));
  if (stated && !/\(aggregate\)\./i.test(stated)) return stated.replace(/\s+/g, ' ').trim();
  const currency = value.currency || '';
  const formatAmount = number => Number.isFinite(Number(number))
    ? Number(number).toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(number);
  const bounds = typedRangeBounds(value);
  const amount = bounds ? `${formatAmount(bounds[0])} to ${currency}${formatAmount(bounds[1])}`
    : formatAmount(value.amount);
  const prefix = { UP_TO: 'Up to ', APPROXIMATE: 'Approximately ', APPROXIMATE_UP_TO: 'Up to approximately ',
    AT_LEAST: 'At least ', AT_MOST: 'At most ', NO_MORE_THAN: 'No more than ', NO_LESS_THAN: 'No less than ',
    MORE_THAN: 'More than ', LESS_THAN: 'Less than ', OVER: 'Over ', UNDER: 'Under ' }[value.qualifier] || '';
  return `${prefix}${currency}${amount} ${basis.label}`.trim();
}
function typedRangeSupported(value) {
  return value?.qualifier !== 'RANGE' || typedRangeBounds(value)!==null;
}
function typedRangeBounds(value) {
  if (value?.amount_low === undefined || value?.amount_high === undefined) return null;
  const low=Number(value.amount_low),high=Number(value.amount_high);
  return Number.isFinite(low)&&Number.isFinite(high)&&low<=high?[low,high]:null;
}
function recordIds(value, fallback) {
  return Array.isArray(value?.record_ids)&&value.record_ids.length>0 ? value.record_ids
    : (Array.isArray(fallback?.record_ids) ? fallback.record_ids : []);
}

/**
 * Return source-bound whole-deal figures for proposal terms. The result is an
 * array because one source can state more than one basis, for example equity
 * value and enterprise value. An empty array means no safe whole-deal figure.
 */
function proposalDealValues(input = {}, maybeValues = []) {
  const normalised = Array.isArray(input) ? { terms: input, values: maybeValues }
    : input?.term ? { terms: [input.term], values: input.values || maybeValues }
      : input;
  const { terms = [], values = [] } = normalised || {};
  const termRows = Array.isArray(terms) ? terms : [];
  const typedRows = Array.isArray(values) ? values : [];
  const output = [];
  for (const term of termRows.filter(consideration)) {
    const full = textOf(term);
    if (!full) continue;
    for (const candidate of explicitCandidates(full)) {
      const typed = typedRows.filter(value => typedMatches({ ...candidate, term }, value));
      // An explicit term is a permitted fallback. A typed value is preferred
      // only when it is source-bound to the same term and amount.
      if (typed.length > 1) continue;
      const value = typed[0];
      if (value && !typedRangeSupported(value)) continue;
      if (!value && !boundTerm(term)) continue;
      const row = { display: candidate.display, amount: value?.amount || candidate.amount,
        currency: value?.currency || candidate.currency, amount_basis: 'AGGREGATE',
        basis: candidate.basis, basis_label: candidate.label, qualifier: candidate.qualifier,
        source: value ? 'TYPED' : 'TERM', source_units: value?.source_units || term.source_units || [],
        record_ids: recordIds(value, term) };
      const key = `${row.basis}:${row.amount}:${row.currency}`;
      const prior = output.findIndex(item => `${item.basis}:${item.amount}:${item.currency}` === key);
      if (prior < 0) output.push(row);
      else if (output[prior].source === 'TERM' && row.source === 'TYPED') output[prior] = row;
    }
    // A typed aggregate may be the only saved representation of the whole deal.
    for (const value of typedRows.filter(item => item.amount_basis === 'AGGREGATE'
      && item.origin === 'SOURCE_REPORTED' && exactSource(term, item) && typedIsWholeDeal(item)
      && typedRangeSupported(item))) {
      const basis = basisOf(typedSubject(value)) || { basis: 'AGGREGATE', label: 'aggregate' };
      const row = { display: typedDisplay(value, basis), amount: value.amount, currency: value.currency || null,
        amount_basis: 'AGGREGATE', basis: basis.basis, basis_label: basis.label,
        qualifier: value.qualifier || qualifierOf(typedDisplay(value, basis)), source: 'TYPED', source_units: value.source_units || [],
        record_ids: recordIds(value, term) };
      const key = `${row.basis}:${row.amount}:${row.currency}`;
      const prior = output.findIndex(item => `${item.basis}:${item.amount}:${item.currency}` === key);
      if (prior < 0) output.push(row);
      else if (output[prior].source === 'TERM' && row.source === 'TYPED') output[prior] = row;
    }
  }
  return output;
}

module.exports = { proposalDealValues };
