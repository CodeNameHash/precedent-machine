'use strict';

const { statSync } = require('node:fs');
const { resolveSeedDatabase } = require('./seed-database');
const { openCohortDatabase } = require('./cohort-database');
const { bmsCollectionSize, privateBmsTargets } = require('./bms-acquisitions');
const { browseDirectory } = require('./directory-filter');
const { originalPrecedent } = require('./original-precedent');
const { hasStoryForLinks } = require('./registered-story');

let cached;
function readIndex(filename) {
  // The private snapshot is installed atomically. Include inode and change
  // time so replacing a same-sized local test or operator file invalidates it.
  const stat = statSync(filename, {bigint:true});
  const identity = [filename,stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join('|');
  if (cached?.identity === identity) return cached.value;
  const db = openCohortDatabase(filename);
  try {
    const installed = name => db.prepare("SELECT 1 FROM main.sqlite_master WHERE type='table' AND name=?").get(name);
    const linksColumn = db.prepare('PRAGMA table_info(deals)').all().some(item => item.name === 'links') ? 'd.links' : "'[]'";
    const agreements = installed('research_agreements') ? 'SELECT DISTINCT deal_id FROM research_agreements' : 'SELECT NULL AS deal_id WHERE 0';
    const rows = db.prepare(`WITH f AS (SELECT deal_id, count(*) AS fields,
      count(*) FILTER(WHERE label LIKE 'Agreement wording · %') AS readings,
      count(*) FILTER(WHERE category = 'Process chronology') AS events,
      count(*) FILTER(WHERE status = 'conflict') AS conflicts,
      count(*) FILTER(WHERE status = 'corroborated') AS corroborated,
      count(*) FILTER(WHERE status = 'supplemented') AS supplemented,
      max(CASE WHEN label = 'Equity value ($M)' AND source_id = 'workbook' AND status != 'conflict' THEN value END) AS equity,
      max(CASE WHEN label = 'Equity value ($M)' AND status = 'conflict' THEN 1 ELSE 0 END) AS equityConflict
      FROM facts GROUP BY deal_id)
      SELECT d.id,d.target,d.buyer,d.announced,d.status,${linksColumn} AS links, f.fields,f.readings,f.events,f.conflicts,
      f.corroborated,f.supplemented,f.equity,f.equityConflict,(a.deal_id IS NOT NULL) AS document,
      row_number() OVER (ORDER BY d.target COLLATE NOCASE,d.announced DESC,d.id) AS targetRank,
      row_number() OVER (ORDER BY d.announced ASC,d.target,d.id) AS earliest
      FROM deals d LEFT JOIN f ON d.id=f.deal_id LEFT JOIN (${agreements}) a ON a.deal_id=d.id
      ORDER BY d.announced DESC,d.target,d.id`).all();
    const deals = rows.map(({links, ...row}) => ({...row, story: Number(hasStoryForLinks(JSON.parse(links || '[]'))), precedent: Number(Boolean(originalPrecedent(row)))}));
    const total = key => deals.reduce((sum,row)=>sum+(row[key] || 0),0);
    const withValue = key => deals.filter(row=>row[key]>0).length;
    const stats = {deals:deals.length,firstAnnounced:deals.at(-1)?.announced || null,lastAnnounced:deals[0]?.announced || null,
      fields:total('fields'),readings:total('readings'),agreements:withValue('readings'),events:total('events'),
      chronologies:withValue('events'),stories:withValue('story'),precedents:withValue('precedent'),documents:withValue('document'),conflicts:total('conflicts')};
    const featured = deals.filter(row=>row.readings).sort((a,b)=>b.readings-a.readings || b.events-a.events)[0] || null;
    const years = db.prepare("SELECT substr(announced,1,4) AS year, count(*) AS count FROM deals WHERE substr(announced,1,4) GLOB '[0-9][0-9][0-9][0-9]' GROUP BY year ORDER BY year").all();
    const choices = column => db.prepare(`SELECT DISTINCT ${column} AS value FROM deals WHERE ${column} != '' ORDER BY ${column} COLLATE NOCASE`).all().map(row=>row.value);
    const sourceLine = installed('source_rows') && db.prepare(`SELECT json_extract(cells,'$[1]') AS text FROM source_rows
      WHERE sheet='README' AND json_extract(cells,'$[0]')='Sources' ORDER BY row_number LIMIT 1`).get()?.text;
    const chartSource = sourceLine?.match(/^Source:\s*([^()]+?)\s*\(/i)?.[1]?.trim() || null;
    const directoryIndex = { deals, privateTargets:privateBmsTargets().map(({slug,target,announced})=>({slug,target,announced})), bmsCollectionSize };
    const value = {chartSource,stats,featured,years,buyers:choices('buyer'),statuses:choices('status'),directoryIndex};
    cached = {identity,value};
    return value;
  } finally { db.close(); }
}
function readDirectory(filename, query = {}) {
  const view = readIndex(filename);
  return {...view, ...browseDirectory(view.directoryIndex, query)};
}
async function getInitialDirectory(query) {
  try { return readDirectory(await resolveSeedDatabase(), query); }
  catch { return null; }
}
module.exports = {readDirectory,getInitialDirectory};
