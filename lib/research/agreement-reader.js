'use strict';

const { gunzipSync } = require('node:zlib');
const { createHash } = require('node:crypto');
const { openCohortDatabase } = require('./cohort-database');

function canonicalAgreementBytes({body_gz,byte_length,canonical_sha256}) {
  const bytes=gunzipSync(body_gz,{maxOutputLength:32*1024*1024});
  if (bytes.length!==byte_length || createHash('sha256').update(bytes).digest('hex')!==canonical_sha256) throw Error('Filing identity mismatch');
  return bytes;
}

function findSection(bytes, page, needle) {
  const content=bytes.subarray(page.start,page.end).toString('utf8');
  const start=content.toLowerCase().indexOf(needle.toLowerCase());
  if (start<0) return null;
  return content.slice(Math.max(0,start-48),start+needle.length+100).replace(/\s+/g,' ').trim();
}

function readAgreement(filename, {deal, at, end: requestedEnd, q}) {
  const db=openCohortDatabase(filename);
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='research_agreements'").get()) return null;
    const document=db.prepare(`SELECT d.id,d.target,d.buyer,d.announced,a.sec_url,a.canonical_sha256,a.byte_length,a.body_gz
      FROM deals d JOIN research_agreements a ON a.deal_id=d.id WHERE d.id=?`).get(deal);
    if (!document) return null;
    const {body_gz: compressed,...metadata}=document;
    const bytes=canonicalAgreementBytes({...metadata,body_gz:compressed});
    const pages=db.prepare('SELECT start,end,reference,heading,article,kind,part FROM research_agreement_sections WHERE deal_id=? ORDER BY start').all(deal);
    const selectedPage=at == null || at === '' ? pages.find(row=>row.kind==='section') || pages[0]
      : pages.find(row=>row.start<=at && at<row.end);
    if (!selectedPage) return null;
    const selected={...selectedPage};
    const matches=[];
    if(q) for(const row of pages) {
      const excerpt=findSection(bytes,row,q);
      if(excerpt) matches.push({start:row.start,heading:row.heading,reference:row.reference,part:row.part,excerpt});
    }
    let focus=null;
    if (at != null && at !== '' && Number(at) >= selected.start) {
      // Bind a direct citation to the same document, bytes and exact quote.
      const citations=db.prepare(`SELECT e.* FROM evidence e JOIN facts f ON f.id=e.fact_id
        WHERE f.deal_id=? AND e.url=?`).all(deal,metadata.sec_url);
      const cited=citations.find(e=>e.quote && e.location.includes('UTF-8 bytes '+at+'–')
        && bytes.subarray(at,at+Buffer.byteLength(e.quote)).equals(Buffer.from(e.quote)));
      const publishedEnd = require('./published-agreement').publishedRangeEnd(metadata,bytes,Number(at),requestedEnd);
      const checkedEnd = publishedEnd ?? require('./bms-clause-evidence').signedRangeEnd(deal,metadata,bytes,Number(at))
        ?? require('./original-precedent').originalRangeEnd(metadata, bytes, Number(at));
      if (publishedEnd > selected.end) selected.end = publishedEnd;
      const end = Math.min(selected.end,checkedEnd ?? (cited ? Number(at)+Buffer.byteLength(cited.quote) : Number(at)));
      if (end > Number(at) || Number(at) > selected.start) focus={start:bytes.subarray(selected.start,at).toString('utf8').length,
        end:bytes.subarray(selected.start,end).toString('utf8').length};
    }
    const index=pages.findIndex(row=>row.start===selected.start);
    return {document:metadata,pages,selected,focus,body:bytes.subarray(selected.start,selected.end).toString('utf8'),
      previous:pages[index-1]?.start??null,next:pages[index+1]?.start??null,matches};
  } finally {db.close();}
}

function readerQuery(query) {
  if(typeof query.deal!=='string' || query.deal.length>120 || (query.q!=null && (typeof query.q!=='string'||query.q.length>160))) return null;
  if(query.at!=null && (typeof query.at!=='string' || !/^\d{1,9}$/.test(query.at))) return null;
  if(query.end!=null && (typeof query.end!=='string' || !/^\d{1,9}$/.test(query.end) || query.at==null || Number(query.end)<=Number(query.at))) return null;
  return {deal:query.deal,...(query.end!=null?{end:Number(query.end)}:{}),at:query.at==null?null:Number(query.at),q:(query.q||'').trim()};
}
module.exports={readAgreement,readerQuery,canonicalAgreementBytes};
