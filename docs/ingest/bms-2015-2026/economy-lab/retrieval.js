'use strict';

const {spans,bytes} = require('./encoding');
const gold = require('../evidence-index.json');
const words = s => (s||'').toLowerCase().match(/[a-z0-9]+/g)||[];
const visible = c => spans(c).filter(({span})=>typeof span.exact_text==='string');
function clip(span,start,end) {
  const text=span.exact_text;
  return {...span, start_byte:span.start_byte+Buffer.byteLength(text.slice(0,start)),
    end_byte:span.start_byte+Buffer.byteLength(text.slice(0,end)), exact_text:text.slice(start,end)};
}
function withRows(rows, change) {
  return rows.flatMap(row => change(row).map(span => ({role:row.role,span})));
}
function intervals(text, re, padding) {
  const ranges=[];
  for (const match of text.matchAll(re)) {
    const start=Math.max(0,match.index-padding), end=Math.min(text.length,match.index+match[0].length+padding);
    const last=ranges.at(-1);
    if (last && start<=last[1]) last[1]=Math.max(last[1],end);
    else ranges.push([start,end]);
  }
  return ranges;
}

function rankSpans(rows,query) {
  const docs=rows.map(({span})=>words(span.exact_text)), vocab=new Set(words(query));
  const avg=docs.reduce((n,d)=>n+d.length,0)/docs.length;
  const dfs=new Map([...vocab].map(term=>[term,docs.filter(d=>d.includes(term)).length]));
  return docs.map((doc,i)=>{
    let score=0;
    for(const term of vocab) {
      const tf=doc.filter(w=>w===term).length, df=dfs.get(term);
      score+=Math.log(1+(docs.length-df+0.5)/(df+0.5))*tf*2.2/(tf+1.2*(0.25+0.75*doc.length/avg));
    }
    return {row:rows[i],score};
  }).sort((a,b)=>b.score-a.score);
}

function jaccard(a,b) {
  const overlap = [...a].filter(x=>b.has(x)).length;
  return overlap/(a.size+b.size-overlap || 1);
}
function nearDedup(rows) {
  const accepted=[];
  for(const row of rows) {
    const tokens=words(row.span.exact_text);
    const grams=new Set(tokens.slice(2).map((_,i)=>tokens.slice(i,i+3).join(' ')));
    if (!accepted.some(x=>jaccard(x.grams,grams)>0.90)) accepted.push({row,grams});
  }
  return accepted.map(x=>x.row);
}

function directSections(rows,c) {
  const refs=new Set([...c.full_section.exact_text.matchAll(/\bSections?\s+(\d+\.\d+(?:\.\d+)?)/gi)].map(m=>m[1]));
  return rows.filter(({role,span})=>{
    if(role!=='cross_references') return true;
    const heading=/^\s*(?:Section\s+)?(\d+\.\d+(?:\.\d+)?)/i.exec(span.exact_text);
    return heading && refs.has(heading[1]);
  });
}

const retrieval = [
  ['owned-only','Restrict evidence to the owned section and its operative units',(rows)=>rows.filter(r=>['operative','chapeau','full_section'].includes(r.role)),
    'reject','Local text can name a consideration amount or condition defined elsewhere.'],
  ['bm25','Retrieve the three highest BM25-ranked spans for the routed family and section heading',
    (rows,c,r)=>rankSpans(rows,r.family_contracts[0].family_key.replaceAll('_',' ')+' '+c.full_section.exact_text.split('\n')[0]).slice(0,3).map(v=>v.row),
    'reject','A small lexical search result cannot establish coverage of the routed section.'],
  ['explicit-edges','Follow only explicitly numbered direct references from the owned section',directSections,
    'defer','Transitive definitions and references may supply material qualifications.'],
  ['amount-windows','Retrieve character windows around monetary mentions for terms work',
    rows=>withRows(rows,({span})=>intervals(span.exact_text,/\$\s*[\d,.]+|\b(?:dollars|USD)\b/gi,180).map(([a,b])=>clip(span,a,b))),
    'scope-only','Potential locator for price research; insufficient for complete extraction.'],
  ['bookends','Keep a head and tail fragment of each source passage',
    rows=>withRows(rows,({span})=>span.exact_text.length<=640?[span]:[clip(span,0,320),clip(span,span.exact_text.length-320,span.exact_text.length)]),
    'reject','Interior exceptions and operative terms can disappear.'],
  ['glossary-demand','Send a glossary entry only when its declared term appears in the owned section',
    (rows,c)=>rows.filter(({role,span})=>{if(role!=='definitions') return true; const term=/[“"]([^”"]{1,90})[”"]/.exec(span.exact_text);return term && c.full_section.exact_text.includes(term[1]);}),
    'defer','A pointer to an introduction can be needed even where its wording is indirect.'],
  ['fuzzy-dedup','Treat highly similar passages as duplicates using word-trigram Jaccard',nearDedup,
    'reject','Near-identical language can differ in amount, actor or polarity; role IDs disappear.'],
  ['override-chain','Index qualification and override language as the primary source for exceptions',
    rows=>withRows(rows,({span})=>intervals(span.exact_text,/\b(?:except|unless|subject to|notwithstanding|provided[, ]+however|provided that)\b/gi,160).map(([a,b])=>clip(span,a,b))),
    'scope-only','Helpful to find candidate exceptions, incomplete as an extraction input.'],
  ['canonical-once','Supply the entire canonical agreement once as the only source range',
    (rows,c,r,source)=>[{role:'document',span:{span_id:'document',start_byte:0,end_byte:Buffer.byteLength(source),exact_text:source}}],
    'provider-dependent','Wider source coverage but all role-specific citations disappear. An API with a cached document has a different cost model.'],
  ['phrase-index','Use exact pre-indexed research quotations and identified canonical positions as the sole evidence',
    (rows,c,r,source,record)=>record.excerpts.flatMap(ex=>ex.spans.map(([a,b])=>({role:'research',span:{span_id:ex.topic,start_byte:a,end_byte:b,exact_text:Buffer.from(source).subarray(a,b).toString()}}))),
    'scope-only','Great for finding already known passages. It cannot discover omitted terms or reconstruct a full clause.'],
  ['paragraph-fingerprint','Keep each unique physical range once and discard all other role rows',
    rows=>{const seen=new Set();return rows.filter(({span})=>{const key=span.start_byte+':'+span.end_byte;if(seen.has(key))return false;seen.add(key);return true;});},
    'reject','Text availability can stay high while the supported citation role disappears.'],
  ['authored-paragraphs','Keep independently authored operative paragraphs and omit their enclosing context',
    rows=>rows.filter(v=>v.role==='operative'),
    'reject','An operative subpart may inherit the payer, timing or scope from its chapeau.'],
];

function covered(rows, excerpt, range) {
  const [a,b]=range;
  return rows.some(({span})=>span.start_byte<=a && span.end_byte>=b
    && Buffer.from(span.exact_text).subarray(a-span.start_byte,b-span.start_byte).toString()===excerpt.text);
}
function roleKeys(rows) {return new Set(rows.map(r=>r.role+'|'+r.span.span_id+'|'+r.span.start_byte+'|'+r.span.end_byte));}
function retrievalTrials(records) {
  return retrieval.map(([id,hypothesis,transform,decision,reason])=>{
    const cases=records.map(({deal,section,messages,source})=>{
      const request=messages.EXTRACTION.message, closure=request.source_closure, input=visible(closure);
      const record=gold.deals.find(g=>g.deal===deal), output=transform(input,closure,request,source,record);
      const pinned=record.excerpts.flatMap(e=>e.spans.map(range=>({e,range}))).filter(({e,range})=>covered(input,e,range));
      const lost=pinned.filter(({e,range})=>!covered(output,e,range));
      const keys=roleKeys(output);
      return {deal,section,baseline_evidence_bytes:bytes(input),candidate_evidence_bytes:bytes(output),
        anchored_quotes_tested:pinned.length,anchored_quotes_missing:lost.length,
        first_missing:lost[0]?{text:lost[0].e.text,range:lost[0].range}:null,
        input_roles:input.length,intact_role_ranges:input.filter(row=>keys.has([...roleKeys([row])][0])).length};
    });
    return {id,hypothesis,domain:'evidence selection',test:'Exact pre-indexed quotations at their selected canonical byte positions within the baseline closure; separate complete role/range retention. Sizes cover evidence only.',decision,reason,cases};
  });
}
module.exports={retrievalTrials};
