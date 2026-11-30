'use strict';

const credential = /^(?:phd|md|jd|mba|cpa|dvm|dsc|esq|pharmd|dr)$/i;
const proxy = 'https://www.sec.gov/Archives/edgar/data/1576263/000114036123051002/edge20012673x2_defm14a.htm';

function resolveExecutivePayIdentity(deal, row) {
  if (row.category !== 'Executive pay') return row;
  const label = (row.label || '').trim();
  if (label && !label.replace(/\./g,'').split(/[\s,]+/).filter(Boolean).every(token => credential.test(token))) return row;
  const fromMiratiTable = deal.id === 'd108' && deal.target === 'Mirati Therapeutics, Inc.' &&
    deal.announced === '2023-10-08' && row.sourceId === 'workbook' && label === 'Ph.D.' &&
    row.location === 'Executive pay · row 236' && row.origin === 'Golden parachute table, DEFM14A 20231102' &&
    row.value.split('\n').includes('Total ($) · 12283589');
  const sourceLabel = label || '(blank)';
  if (!fromMiratiTable) return { ...row, sourceLabel:row.label, label:'Executive name unavailable', definition:'Source label: ' + sourceLabel };
  return { ...row, sourceLabel:row.label, label:'Charles M. Baum, M.D., Ph.D.', evidence:[{
    kind:'independent', label:'Mirati definitive proxy statement, November 2, 2023',
    value:'The proxy identifies the executive whose workbook entry reads “Ph.D.”.',
    url:proxy, location:'Golden Parachute Compensation · first named executive officer',
    quote:'Charles M. Baum, M.D., Ph.D.  2,862,329  9,387,260  34,000  —  12,283,589',
    note:'Table cells are separated by spaces. The Total ($) column matches Executive pay row 236.'
  }, ...row.evidence] };
}
module.exports = { resolveExecutivePayIdentity };
