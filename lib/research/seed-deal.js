'use strict';

const { resolveExecutivePayIdentity } = require('./executive-pay-identity');

function attachClauseOffsets(db, deal, evidence, rows) {
  const installed = db.prepare("SELECT 1 FROM main.sqlite_master WHERE type='table' AND name='research_agreements'").get();
  const agreement = installed && db.prepare('SELECT sec_url,canonical_sha256,byte_length FROM research_agreements WHERE deal_id=?').get(deal.id);
  const { supplementBmsEvidence } = require('./bms-clause-evidence');
  if (!agreement) {
    evidence.unshift(...supplementBmsEvidence(deal,rows,null,null));
    return false;
  }
  const candidates = evidence.filter(item => item.quote && item.url === agreement.sec_url);
  if (!candidates.length && !rows?.some(row => row.label.startsWith('Agreement wording · '))) return true;
  const { canonicalAgreementBytes } = require('./agreement-reader');
  const { body_gz } = db.prepare('SELECT body_gz FROM research_agreements WHERE deal_id=?').get(deal.id);
  const body = canonicalAgreementBytes({ ...agreement, body_gz });
  const additions = supplementBmsEvidence(deal,rows,agreement,body);
  evidence.unshift(...additions);
  for (const item of [...candidates,...additions.filter(item => item.quote)]) {
    const [, range, extra] = item.location.split('UTF-8 bytes ');
    const span = extra === undefined && range && /^(\d+)[–-](\d+)$/.exec(range);
    if (!span) continue;
    const start = Number(span[1]), end = Number(span[2]);
    if (end > start && end <= body.length && body.subarray(start,end).equals(Buffer.from(item.quote))) item.clauseOffset = start;
  }
  return true;
}

function readSeedDeal(db, id) {
  const deal = db.prepare('SELECT id,target,buyer,announced,status,links FROM deals WHERE id=?').get(id || '');
  if (!deal) return require('./bms-dossier').privateDossier(id) || { deal: null, rows: [] };
  const rows = db.prepare(`
    SELECT f.id,f.label,f.value,f.category,f.source_id AS sourceId,
           files.name AS sourceName,f.origin,f.location,f.definition,f.status
    FROM facts f LEFT JOIN files ON files.id=f.source_id
    WHERE f.deal_id=? ORDER BY f.id
  `).all(id);
  const evidence = db.prepare(`
    SELECT e.* FROM evidence e
    JOIN facts f ON f.id=e.fact_id WHERE f.deal_id=? ORDER BY e.id
  `).all(id);
  const byId = new Map(rows.map(row => {
    row.evidence = [];
    return [row.id, row];
  }));
  const hasAgreement = attachClauseOffsets(db,deal,evidence,rows);
  for (const entry of evidence) {
    const {label,value,url,location,kind,quote,note,clauseOffset} = entry;
    byId.get(entry.fact_id).evidence.push({label,value,url,location,kind,quote:quote || '',note:note || '', ...(clauseOffset != null ? {clauseOffset} : {})});
  }
  rows.push(...require('./adviser-fee-facts').adviserFeeFacts(deal));
  rows.push(...require('./original-advisers').originalAdviserRows(deal, rows));
  const { originalPrecedent, originalPrecedentRows } = require('./original-precedent');
  const precedent = originalPrecedent(deal);
  if (precedent) {
    const document = hasAgreement && db.prepare('SELECT sec_url,canonical_sha256 FROM research_agreements WHERE deal_id=?').get(id);
    rows.push(...originalPrecedentRows(deal, document));
  }
  const links = JSON.parse(deal.links);
  require('./bms-dossier').supplementPublic(db, deal, links, rows);
  return { deal: { ...deal, ...(precedent ? { precedent } : {}), hasAgreement, links }, rows: rows.map(row => resolveExecutivePayIdentity(deal, row)) };
}

module.exports = { readSeedDeal, attachClauseOffsets };
