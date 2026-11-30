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
    if (row.category === 'Deal and timing') {
      if (/^(Structure|Consideration|CVR)$/.test(row.label)) return 'agreement';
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

function reportedGroup(row) {
  if (['Economics', 'Deal and timing'].includes(row.category) && ['Price per share ($)', 'Equity value ($M)', 'Premium to unaffected price'].includes(row.label)) return 'agreement';
  return legalGroup(row);
}

function legalRows(active, rows) {
  const readings = rows.filter(row => wording(row) || row.sourceId === 'precedent');
  if (!readings.length) return rows.filter(row => {
    const group = reportedGroup(row);
    return group && row.value != null && String(row.value).trim() !== '' && (active === 'agreement' || active === 'legal-summary' || group === active);
  });
  if (active === 'agreement') return readings;
  if (active === 'legal-summary') return rows.filter(row => legalGroup(row));
  return rows.filter(row => legalGroup(row) === active);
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

module.exports = { headings, wording, termName, legalGroup, reportedGroup, legalRows, legalSynopsis };
