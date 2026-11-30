'use strict';

const { openCohortDatabase } = require('./cohort-database');

const { comparisonLabels, processLabels, advisorLabels } = require('./compare-seed');
const {privateBmsTargets} = require('./bms-acquisitions');
const {privateDossier} = require('./bms-dossier');

module.exports = function loadSeedComparison(filename,view = 'premiums') {
  const db = openCohortDatabase(filename);
  try {
    const deals = db.prepare('SELECT id,target,buyer,announced,status FROM deals ORDER BY announced DESC,target,id').all();
    const byId = new Map(deals.map(deal => [deal.id, { ...deal, fields: {} }]));
    const selectedLabels = view === 'process' ? [...processLabels,...advisorLabels]
      : comparisonLabels.filter(label => !processLabels.includes(label));
    const marks = selectedLabels.map(() => '?').join(',');
    const processMarks = processLabels.map(() => '?').join(',');
    const sources = view === 'process'
      ? `(source_id IN ('workbook','independent') OR (source_id='backup' AND label IN (${processMarks})))`
      : "source_id IN ('workbook','independent')";
    const params = view === 'process' ? [...processLabels,...selectedLabels] : selectedLabels;
    const facts = db.prepare(`SELECT id,deal_id,label,value,status,source_id FROM facts WHERE ${sources} AND label IN (${marks})
      ORDER BY CASE source_id WHEN 'workbook' THEN 0 WHEN 'independent' THEN 1 ELSE 2 END,id`).all(...params);
    for (const fact of facts) {
      const fields = byId.get(fact.deal_id).fields;
      if (Object.hasOwn(fields, fact.label)) {
        if (fact.source_id === 'backup') continue;
        if (fact.source_id === 'independent' && fields[fact.label].status !== 'supplemented') continue;
        throw new Error('Ambiguous field in seed comparison');
      }
      fields[fact.label] = { id: fact.id, value: fact.value, status: fact.status };
    }
    const result = [...byId.values()];
    if (view === 'process') {
      for (const {slug} of privateBmsTargets()) {
        const {deal,rows} = privateDossier('bms-' + slug);
        const fields = Object.fromEntries(rows.filter(row => processLabels.includes(row.label))
          .map(row => [row.label,{id:row.id,value:row.value,status:row.status,calculated:Boolean(row.calculated)}]));
        if (!Object.keys(fields).length || result.some(row => row.id === deal.id ||
          row.target === deal.target && row.buyer === deal.buyer && row.announced === deal.announced)) continue;
        result.push({id:deal.id,target:deal.target,buyer:deal.buyer,announced:deal.announced,status:deal.status,fields});
      }
      result.sort((a,b)=>(b.announced || '').localeCompare(a.announced || '') ||
        a.target.localeCompare(b.target) || a.id.localeCompare(b.id));
    }
    return result;
  } finally {
    db.close();
  }
};
