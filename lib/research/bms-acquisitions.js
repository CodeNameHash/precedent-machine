'use strict';

const inventory = require('./bms-acquisitions.json');
const { openCohortDatabase } = require('./cohort-database');

function inventoryRecords(db) {
  const hasAgreements = db.prepare("SELECT 1 FROM main.sqlite_master WHERE name='research_agreements' AND type='table'").get();
  const lookup = hasAgreements && db.prepare(`
    SELECT d.id FROM deals d JOIN research_agreements a ON a.deal_id=d.id
    WHERE d.target=? AND d.buyer='Bristol-Myers Squibb Company'
      AND d.announced=? AND a.sec_url=?
  `);
  return inventory.map(({ sources, notes, ...row }) => {
    const agreementUrl = sources.agreement?.url || null;
    const matches = lookup && agreementUrl ? lookup.all(row.target,row.announced,agreementUrl) : [];
    const dealId = matches.length === 1 ? matches[0].id : null;
    return { ...row, agreementUrl, dealId, dossierId: row.targetType === 'private' ? 'bms-' + row.slug : dealId,
      sources: Object.values(sources),
      notes: notes.map(({label,text,sourceKeys}) => ({label,text,sourceUrls:sourceKeys.map(key=>sources[key].url)})),
    };
  });
}

function readBmsAcquisitions(filename) {
  const db = openCohortDatabase(filename);
  try {
    return inventoryRecords(db);
  } finally {
    db.close();
  }
}

function privateBmsTargets() {
  return inventory.filter(row => row.targetType === 'private').map(({ slug,target,announced }) => ({ slug,target,announced }));
}

module.exports = { inventoryRecords, readBmsAcquisitions, privateBmsTargets, bmsCollectionSize: inventory.length };
