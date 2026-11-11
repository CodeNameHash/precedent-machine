'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createCombinedLawyerReadingDraft}=require('../../lib/server/combined-lawyer-reading-draft');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..'),BASE=path.join(ROOT,'.extract-runs');
const sha=value=>createHash('sha256').update(typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value)).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file));
const APPROVED_TERM_TEXT=[
  {event_id:'occurrence:cf46d510698de46fe7d365faa31be84c3268553554d1684211ee52dc7e780889',
    card_role:'PROPOSAL_TERM',term_label:'CONSIDERATION',source_indices:[8],
    original_text:'The proposed consideration was a potential partnership with RayzeBio on a global basis, specifically involving RYZ101.',
    safe_replacement:'Potential global partnership involving RYZ101; financial consideration is not stated in the cited passage.'},
  {event_id:'occurrence:e9f13ab9392b7eb632beadc5263d9fff242cff0bce0d5884c6999546575de177',
    card_role:'NDA_STANDSTILL',term_label:null,source_indices:[30],
    original_text:'Standstill ended upon announcement of a proposed transaction.',
    safe_replacement:'Standstill falls away upon proposed-transaction announcement.'}
];
function permittedPlacement(placement,layout,finding){
  if(['NONE','EVENT_POINT','BOARD_POINT','BOARD_DETERMINATION'].includes(placement.card_role))return true;
  return !!finding&&finding.event_id===layout.event_id&&finding.section==='detail.terms'
    &&APPROVED_TERM_TEXT.some(row=>row.event_id===finding.event_id&&row.card_role===placement.card_role
      &&row.term_label===(placement.term_label??null)&&row.original_text===finding.original_text
      &&row.safe_replacement===finding.safe_replacement&&equal(row.source_indices,finding.source_indices));
}
function rebindClaimPlacement(layout,originalId,successorId,finding=null){
  const placements=layout.claims.filter(row=>row.claim_id===originalId);
  assert.equal(placements.length,1);assert(permittedPlacement(placements[0],layout,finding));
  placements[0].claim_id=successorId;
  if(layout.title_claim_id===originalId)layout.title_claim_id=successorId;
}
function apply(config){
  const input=path.resolve(ROOT,config.input_directory),output=path.resolve(ROOT,config.output_directory);
  assert(input.startsWith(BASE+path.sep)&&output.startsWith(BASE+path.sep)&&!fs.existsSync(output));
  const readingFile=path.join(input,'reading.json'),basisFile=path.join(input,'basis.json'),unitsFile=path.join(input,'source-units.json');
  const parentReading=read(readingFile),parentBasis=read(basisFile),units=read(unitsFile),review=read(path.resolve(ROOT,config.review_file));
  assert.equal(review.schema,'post-ready-reading-source-review/1');assert(review.findings.length>0);
  assert.equal(review.reading_sha256,sha(fs.readFileSync(readingFile)));assert.equal(review.basis_sha256,sha(fs.readFileSync(basisFile)));
  assert.equal(review.source_units_sha256,sha(fs.readFileSync(unitsFile)));
  const basis=structuredClone(parentBasis),changed=[];
  for(const finding of review.findings){
    const event=basis.event_account.events.find(row=>row.event_id===finding.event_id);
    const layout=basis.layout.events.find(row=>row.event_id===finding.event_id);assert(event&&layout);
    if(finding.section.startsWith('detail.')){
      const claims=event.claims.filter(claim=>claim.text===finding.original_text);assert.equal(claims.length,1);
      const original=claims[0],placements=layout.claims.filter(row=>row.claim_id===original.claim_id);
      assert.equal(placements.length,1);assert(permittedPlacement(placements[0],layout,finding));
      const sources=new Set(original.references.flatMap(reference=>reference.evidence_span_ids).map(id=>{
        const span=basis.fact_account.evidence_catalog.find(row=>row.evidence_span_id===id);assert(span);return units.find(unit=>unit.source_unit_id===span.source_unit_id)?.index;
      }));
      assert(finding.source_indices.every(index=>sources.has(index)));
      const body={fact_account_id:original.fact_account_id,membership_id:original.membership_id,
        text:finding.safe_replacement,references:structuredClone(original.references)};
      const successor={...body,claim_id:contentId('combined-event-claim',body),checks:{structural:'PASS',model:{state:'NOT_CHECKED',assessment_id:null},human:'NOT_REVIEWED'},presentation:{state:'DRAFT',reason:null}};
      assert(!event.claims.some(claim=>claim.claim_id===successor.claim_id));
      event.claims[event.claims.indexOf(original)]=successor;
      event.presentation.displayable_claim_ids=event.presentation.displayable_claim_ids.map(id=>id===original.claim_id?successor.claim_id:id);
      rebindClaimPlacement(layout,original.claim_id,successor.claim_id,finding);
      changed.push({finding,original,successor});
    }else{
      assert.match(finding.section,/^reading_limitations\[\d+\]$/);const index=Number(finding.section.match(/\d+/)[0]);
      assert.equal(layout.reading_limitations[index],finding.original_text);layout.reading_limitations[index]=finding.safe_replacement;
      changed.push({finding,original:finding.original_text,successor:finding.safe_replacement});
    }
  }
  const {event_account_id:oldEvent,...eventBody}=basis.event_account;
  basis.event_account={...eventBody,event_account_id:contentId('combined-event-account',eventBody)};
  const {layout_id:oldLayout,...layoutBody}=basis.layout;layoutBody.event_account_id=basis.event_account.event_account_id;
  basis.layout={...layoutBody,layout_id:contentId('combined-lawyer-reading-layout',layoutBody)};
  const body={schema:'post-ready-source-text-correction/1',parent_revision:parentReading.revision,
    parent_reading_sha256:sha(fs.readFileSync(readingFile)),parent_basis_sha256:sha(fs.readFileSync(basisFile)),
    source_review_sha256:sha(fs.readFileSync(path.resolve(ROOT,config.review_file))),changes:changed,
    reviewer_kind:'AGENT_SOURCE_CORRECTION',human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  const receipt={...body,correction_id:contentId('post-ready-source-text-correction',body)};basis.post_ready_source_text_correction=receipt;
  const rendered=createCombinedLawyerReadingDraft(basis),reading={...parentReading,...rendered,event_account:basis.event_account,layout:basis.layout,
    post_ready_source_text_correction:receipt};
  assert.notEqual(reading.revision,parentReading.revision);assert.equal(reading.draft.events.length,parentReading.draft.events.length);
  for(const finding of review.findings){const text=JSON.stringify(reading.draft.events.find(row=>row.id===finding.event_id));
    assert(!text.includes(finding.original_text));assert(text.includes(finding.safe_replacement));}
  fs.mkdirSync(output,{mode:0o700});for(const [name,value] of Object.entries({reading,basis,'source-units':units,receipt}))saveExclusive(path.join(output,name+'.json'),value);
  return {output_directory:config.output_directory,correction_id:receipt.correction_id,revision:reading.revision};
}
module.exports={apply,rebindClaimPlacement};
if(require.main===module)console.log(JSON.stringify(apply(JSON.parse(fs.readFileSync(process.argv[2])))));
