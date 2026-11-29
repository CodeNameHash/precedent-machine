'use strict';

const { comparisonLabels } = require('./compare-seed');

module.exports = function loadSeedComparison(filename) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(filename, { readOnly: true });
  try {
    db.exec('BEGIN');
    const deals = db.prepare('SELECT id,target,buyer,announced,status FROM deals ORDER BY announced DESC,target,id').all();
    const byId = new Map(deals.map(deal => [deal.id, { ...deal, fields: {} }]));
    const marks = comparisonLabels.map(() => '?').join(',');
    const facts = db.prepare(`SELECT deal_id,label,value,status,source_id FROM facts WHERE source_id IN ('workbook','independent') AND label IN (${marks}) ORDER BY CASE source_id WHEN 'workbook' THEN 0 ELSE 1 END,id`).all(...comparisonLabels);
    for (const fact of facts) {
      const fields = byId.get(fact.deal_id).fields;
      if (Object.hasOwn(fields, fact.label)) {
        if (fact.source_id === 'independent' && fields[fact.label].status !== 'supplemented') continue;
        throw new Error('Ambiguous field in seed comparison');
      }
      fields[fact.label] = { value: fact.value, status: fact.status };
    }
    return [...byId.values()];
  } finally {
    db.close();
  }
};
