'use strict';

// Attach original SEC agreements to an *offline copy* of the imported seed.
// The manifest maps a private deal ID to an original exhibit already tied to
// that deal by independent evidence. No exhibit is fetched by this program.
const fs = require('node:fs');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { DatabaseSync } = require('node:sqlite');
const { createSecIntakeAdapter } = require('../../lib/product/sec-intake');
const { sectionizeAdmittedSource } = require('../../lib/canonical-v2/native-producer/deterministic-sectionizer');
const sha = x => crypto.createHash('sha256').update(x).digest('hex');

function navigation(canonical, hash) {
  const bytes = Buffer.from(canonical);
  const tree = sectionizeAdmittedSource({ source_text: canonical, document_hash: hash });
  const groups = new Map(tree.nodes.filter(n => n.kind === 'ARTICLE').map(n => [n.section_id,n]));
  const sections = tree.nodes.filter(n => n.kind === 'SECTION').sort((a,b) => a.start-b.start);
  const items = [];
  function add(start,end,reference,heading,group,kind) {
    if (end <= start) return;
    // Cap reader pages, retaining the exact intervening bytes and a stable offset.
    let number = 0;
    while (start < end) {
      let stop = end;
      if (end-start > 26000) {
        const cut = start+24000;
        const newline = bytes.lastIndexOf(10,cut);
        stop = newline >= start+12000 ? newline+1 : cut;
        while ((bytes[stop] & 0xC0) === 0x80) stop++;
      }
      items.push({start,end:stop,reference,heading,group,kind,part:++number});
      start = stop;
    }
  }
  for (const node of sections) {
    if (node.end<=node.start || node.end>bytes.length ||
        sha(bytes.subarray(node.start,node.end))!==node.text_sha256) throw Error('Section hash mismatch');
  }
  // An exhibit heading contains all of its numbered child sections. Partition
  // the document at their boundaries and assign each byte to the innermost one.
  const points=[...new Set([0,bytes.length,...sections.flatMap(n=>[n.start,n.end])])].sort((a,b)=>a-b);
  const ranges=[];
  for(let i=1;i<points.length;i++) {
    const start=points[i-1],end=points[i];
    const cover=sections.filter(n=>n.start<=start && n.end>=end)
      .sort((a,b)=>b.depth-a.depth || b.start-a.start || a.end-b.end)[0];
    if(ranges.length && ranges.at(-1).node===cover) ranges.at(-1).end=end;
    else ranges.push({start,end,node:cover});
  }
  const byId=new Map(tree.nodes.map(n=>[n.section_id,n]));
  for(const {start,end,node} of ranges) {
    if(!node) {
      add(start,end,'',start===0 && sections.length ? 'Cover and introductory material' : 'Filing text','Filing text','filing');
      continue;
    }
    const parent=groups.get(node.parent_section_id) || byId.get(node.parent_section_id);
    const group=parent && parent.kind!=='ROOT' ? [parent.reference,parent.heading].filter(Boolean).join(' · ') : 'Agreement';
    add(start,end,node.reference,node.heading || 'Section '+node.reference,group,'section');
  }
  if (!items.length || items[0].start !== 0 || items.at(-1).end !== bytes.length ||
      items.some((p,i) => i>0 && p.start !== items[i-1].end)) throw new Error('Navigation lost source bytes');
  return items;
}

async function attach(db, manifest) {
  db.exec(`CREATE TABLE research_agreements(deal_id TEXT PRIMARY KEY REFERENCES deals(id), sec_url TEXT NOT NULL,
    raw_sha256 TEXT NOT NULL,canonical_sha256 TEXT NOT NULL,byte_length INTEGER NOT NULL,body_gz BLOB NOT NULL);
    CREATE TABLE research_agreement_sections(deal_id TEXT NOT NULL REFERENCES research_agreements(deal_id),start INTEGER NOT NULL,
    end INTEGER NOT NULL,reference TEXT NOT NULL,heading TEXT NOT NULL,article TEXT NOT NULL,kind TEXT NOT NULL,part INTEGER NOT NULL,
    PRIMARY KEY(deal_id,start));`);
  const insertDoc = db.prepare('INSERT INTO research_agreements VALUES(?,?,?,?,?,?)');
  const insertSection = db.prepare('INSERT INTO research_agreement_sections VALUES(?,?,?,?,?,?,?,?)');
  for (const row of manifest) {
    const match = db.prepare(`SELECT count(*) AS n FROM facts JOIN evidence ON facts.id=evidence.fact_id
      WHERE facts.deal_id=? AND evidence.kind='independent' AND evidence.url=?`).get(row.deal,row.url);
    if (!match.n) throw Error('Filing missing a source link on its seed deal: '+row.deal);
    const html = fs.readFileSync(row.raw);
    if (sha(html)!==row.raw_sha256) throw Error('Raw filing hash mismatch');
    let canonical;
    if (row.canonical) {
      canonical = fs.readFileSync(row.canonical,'utf8');
      if (sha(canonical)!==row.canonical_sha256) throw Error('Canonical filing hash mismatch');
    } else {
      const adapter = createSecIntakeAdapter({fetchImpl:async () => ({url:row.url,status:200,
        headers:new Headers({'content-type':'text/html'}),arrayBuffer:async()=>html})});
      canonical = (await adapter.intake({url:row.url})).canonical_text;
    }
    const bytes=Buffer.from(canonical);
    const hash=sha(bytes);
    const index=navigation(canonical,hash);
    insertDoc.run(row.deal,row.url,row.raw_sha256,hash,bytes.length,zlib.gzipSync(bytes));
    for (const s of index) insertSection.run(row.deal,s.start,s.end,s.reference,s.heading,s.group,s.kind,s.part);
    console.log(JSON.stringify({deal:row.deal,bytes:bytes.length,sections:index.filter(s=>s.kind==='section'&&s.part===1).length,readerPages:index.length}));
  }
}
async function main() {
  const [database,manifest]=process.argv.slice(2);
  const db=new DatabaseSync(database);
  try {
    db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
    await attach(db,JSON.parse(fs.readFileSync(manifest,'utf8')));
    db.exec('COMMIT');
  } finally {db.close();}
}
if(require.main===module) main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={navigation};
