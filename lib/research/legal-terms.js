const { economicField } = require('./seed-deal-financials');
const { sectionFor } = require('./seed-deal-sections');

const headings = {
  agreement: 'Structure and consideration',
  protections: 'Deal protection and termination',
  regulatory: 'Antitrust',
  closing: 'Closing conditions',
};
const wording = row => row.label.startsWith('Agreement wording · ');
const termName = row => row.label.replace(/^Agreement wording · /, '');

function legalGroup(row) {
  if (row.sourceId === 'precedent') return row.legalGroup;
  if (!wording(row)) {
    if (economicField(row)) return null;
    if (row.category === 'Deal and timing') {
      if (row.label === 'Structure') return 'agreement';
      if (/regulatory approval|Second Request/i.test(row.label)) return 'regulatory';
    }
    if (row.category === 'Economics' && /^(Break|Reverse) fee/i.test(row.label)) return 'protections';
    if (row.category === 'Antitrust and MAE terms' && row.label === 'CVR terms') return 'agreement';
    if (row.category === 'Deal protection' && /share of buyer|consideration|rollover investors/i.test(row.label)) return 'agreement';
    const section = sectionFor(row);
    return Object.hasOwn(headings, section) ? section : null;
  }
  if (/conditions|closing|tender threshold|minimum tender/i.test(row.label)) return 'closing';
  if (/end date|outside date|fee|termination/i.test(row.label)) return 'protections';
  return 'agreement';
}

function legalRows(active, rows) {
  return rows.filter(row => {
    const group = legalGroup(row);
    return group && row.value != null && String(row.value).trim() !== '' && (active === 'legal-summary' || group === active);
  });
}

// These pairings describe the subject, never an inference that values agree.
const matchingTopics = [
  [/^Structure$/, /^(Structure|Structure and consideration)$/i],
  [/^CVR terms$/, /^(Contingent payment|Offer consideration)$/i],
  [/^Outside date$/, /^(Outside date|End date)$/i],
  [/^Break fee(?: |$)/i, /^(Target fee|Seller fee and tail|Termination fees)$/i],
  [/^Reverse fee(?: |$)/i, /^(Reverse fee|Termination fees)$/i],
];

function clauseAndReportedRows(rows) {
  const clauses = [], reported = [];
  for (const row of rows) {
    if (wording(row) || row.sourceId === 'precedent') clauses.push(row);
    else reported.push(row);
  }
  const paired = new Map();
  const remaining = [];
  for (const supplied of reported) {
    const topic = matchingTopics.find(([field]) => field.test(supplied.label));
    const sameTopic = topic ? clauses.filter(row => topic[1].test(termName(row))) : [];
    if (sameTopic.length === 1) {
      const id = sameTopic[0].id;
      if (!paired.has(id)) paired.set(id, []);
      paired.get(id).push(supplied);
    } else remaining.push(supplied);
  }
  return {clauses,paired,remaining};
}

function legalSynopsis(active, rows) {
  const list = legalRows(active, rows);
  if (!list.length) return 'No recorded terms';
  if (active === 'legal-summary') {
    const original = list.filter(row => row.sourceId === 'precedent').length;
    if (original) return original + ' original Precedent Machine terms';
    const clauses = list.filter(wording).length;
    return clauses ? `${clauses} draft clause readings and available deal terms` : 'Recorded deal terms only';
  }
  const first = list.find(row => row.sourceId === 'precedent') || list.find(wording) || list[0];
  return wording(first) || first.sourceId === 'precedent' ? first.value : termName(first) + ' · ' + first.value;
}

module.exports = { headings, wording, termName, legalGroup, legalRows, legalSynopsis, clauseAndReportedRows };
