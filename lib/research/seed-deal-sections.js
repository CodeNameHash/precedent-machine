'use strict';

const sections = [
  ['overview','Overview'], ['economics','Economics'], ['process','Sale process'],
  ['agreement','Agreement wording'], ['protections','Deal protection'], ['regulatory','Antitrust'], ['closing','Closing conditions'], ['legal-summary','Full legal summary'],
  ['advisers','Advisers'], ['compensation','Executive pay'], ['sources','Sources & checks'],
];
const categories = {
  'Deal and timing':'overview', Economics:'economics', 'Sale process':'process', 'Bid history':'process',
  'Process chronology':'process', 'Deal protection':'protections', 'Antitrust and MAE':'regulatory',
  'Antitrust and MAE terms':'regulatory', Advisers:'advisers', 'Executive compensation':'compensation',
  'Executive pay':'compensation', 'Sources and checks':'sources', 'Export details':'sources',
};
const dateLabels = ['NDA date','Exclusivity start','Exclusivity end','Signed','Announced','Stockholder meeting','Closed'];

function sectionFor(row) {
  if (row.sourceId === 'precedent') return row.legalGroup;
  if (row.label.startsWith('Agreement wording · ')) return 'agreement';
  if (/^Antitrust and MAE/.test(row.category)) {
    if (/MAE|carve-out|clinical-hold/i.test(row.label)) return 'closing';
    if (/outside date|lost-premium/i.test(row.label)) return 'protections';
    if (/CVR/i.test(row.label)) return 'economics';
  }
  if (row.category === 'Independent research') {
    if (/counsel|advisor|bank/i.test(row.label)) return 'advisers';
    if (/extension|termination fee/i.test(row.label)) return 'protections';
    if (/premium|cash|per share|CVR/i.test(row.label)) return 'economics';
    return 'sources';
  }
  return categories[row.category] || 'sources';
}

function dateValue(value) {
  if (!/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(value)) return null;
  if (value.length === 4) return value;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = value.length === 10 ? Number(value.slice(8)) : 1;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null;
  return new Intl.DateTimeFormat('en-US', { year:'numeric', month:'short', ...(value.length === 10 ? {day:'numeric'} : {}), timeZone:'UTC' }).format(parsed);
}

function headlineValue(row) {
  if (!/^\d+(?:\.\d+)?$/.test(row.value)) return row.value;
  if (row.label === 'Equity value ($M)') {
    const millions = Number(row.value);
    const [scale,unit] = millions >= 1e6 ? [1e6,'T'] : millions >= 1000 ? [1000,'B'] : [1,'M'];
    return '$' + (millions / scale).toLocaleString('en-US',{maximumFractionDigits:2}) + unit;
  }
  if (row.label === 'Price per share ($)') return '$' + row.value;
  return row.value;
}

function safeExternal(url) {
  try {
    const link = new URL(url);
    return ['http:', 'https:'].includes(link.protocol) ? link.href : null;
  } catch { return null; }
}

module.exports = { sections, sectionFor, dateLabels, dateValue, safeExternal, headlineValue };
