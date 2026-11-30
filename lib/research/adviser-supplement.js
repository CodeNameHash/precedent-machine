'use strict';

// Match displayed legal or trading names only within one named client and role.
// Parent organizations and their separately named subsidiaries remain distinct.
const aliases = [
  ['goldman sachs','goldman sachs and co'],
  ['centerview','centerview partners'],
  ['skadden','skadden arps slate meagher and flom'],
  ['cravath','cravath swaine and moore'],
  ['paul weiss','paul weiss rifkind wharton and garrison'],
  ['evercore','evercore group'],
  ['morgan stanley','morgan stanley and co'],
];

function firmKey(name) {
  const key = String(name).toLowerCase().replace(/&/g,' and ').replace(/[.,]/g,'')
    .replace(/\s+/g,' ').trim().replace(/\s+(?:llc|llp|inc|lp)$/,'').trim();
  return aliases.find(names => names.includes(key))?.[0] || key;
}

function roleRows(rows, matrix) {
  const additions = [], covered = [];
  for (const row of rows) {
    const role = /^(Target|Buyer) (bank|counsel)$/.exec(row.label);
    if (!role) continue;
    const firms = row.value.split(';').map(name => name.trim()).filter(Boolean);
    const type = role[2] === 'bank' ? 'Financial adviser' : 'Legal adviser';
    const party = matrix?.parties[role[1] === 'Target' ? 0 : 1];
    const known = matrix?.rows.find(item => item.type === type)?.values.get(party) || [];
    const listed = new Set(known.map(firmKey));
    const extra = row.status === 'conflict' ? firms : firms.filter(firm => !listed.has(firmKey(firm)));
    if (extra.length) additions.push({row,firms:extra});
    if (!extra.length && firms.length) covered.push(row);
  }
  return {additions,covered};
}

module.exports = {roleRows,firmKey};
