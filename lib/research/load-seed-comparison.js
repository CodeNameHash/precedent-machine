'use strict';

const { openCohortDatabase } = require('./cohort-database');

const { comparisonLabels } = require('./compare-seed');

module.exports = function loadSeedComparison(filename) {
  const db = openCohortDatabase(filename);
  try {
    const deals = db.prepare('SELECT id,target,buyer,announced,status FROM deals ORDER BY announced DESC,target,id').all();
    const byId = new Map(deals.map(deal => [deal.id, { ...deal, fields: {} }]));
    const marks = comparisonLabels.map(() => '?').join(',');
    const facts = db.prepare(`SELECT id,deal_id,label,value,status,source_id FROM facts WHERE source_id IN ('workbook','independent') AND label IN (${marks}) ORDER BY CASE source_id WHEN 'workbook' THEN 0 ELSE 1 END,id`).all(...comparisonLabels);
    for (const fact of facts) {
      const fields = byId.get(fact.deal_id).fields;
      if (Object.hasOwn(fields, fact.label)) {
        if (fact.source_id === 'independent' && fields[fact.label].status !== 'supplemented') continue;
        throw new Error('Ambiguous field in seed comparison');
      }
      fields[fact.label] = { id: fact.id, value: fact.value, status: fact.status };
    }
    return [...byId.values()];
  } finally {
    db.close();
  }
};
