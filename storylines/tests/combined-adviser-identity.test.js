'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {createCombinedAdviserIdentityLinks:create,validateCombinedAdviserIdentityLinks:validate}=require('../lib/server/combined-adviser-identity');
const sha=value=>createHash('sha256').update(value).digest('hex');
const fs=require('node:fs'),path=require('node:path');
const savedConfig=path.resolve(__dirname,'../.extract-runs/taleo-adviser-links-config-20261019.json');
test('reviewed Taleo adviser links preserve six exact attendance sources and refuse reuse',
  {skip:!fs.existsSync(savedConfig)},()=>{
    const config=JSON.parse(fs.readFileSync(savedConfig));
    const dir=fs.mkdtempSync(path.resolve(__dirname,'../.extract-runs/adviser-link-test-'));
    const destination=path.join(dir,'result');
    const {prepare}=require('../scripts/experiments/prepare-reviewed-adviser-links.cjs');
    const result=prepare({...config,destination});
    assert.equal(result.links.length,6);
    assert.equal(result.identity_links_id,'combined-adviser-identity-links:a32c1afb1c9a08d23ad8dce891e5fc5b1397278059bd592d2d7529bbcdf20e49');
    assert(result.links.every(row=>row.references.length===2&&row.alias_record_refs.length===0));
    assert.throws(()=>prepare({...config,destination}));
  });
const seal=(kind,value,key)=>{const copy=structuredClone(value);delete copy[key];return {...copy,[key]:contentId(kind,copy)};};
function fixture(){
  const texts=['Counsel A LLP (“Counsel A”), legal counsel to Target.','Representatives of Counsel A were present.'];
  const canonical_bytes=Buffer.from(texts.join('\n')),first=Buffer.byteLength(texts[0]);
  const source_units=texts.map((text,index)=>({source_unit_id:'unit'+index,document_id:'document',text,
    start_byte:index?first+1:0,end_byte:index?canonical_bytes.length:first}));
  const source_account={source:'synthetic immutable test source'};
  const defs=[['adviser.engagement',{adviser:'Counsel A LLP',client:'Target',disclosed_role:'Legal counsel',engagement_date:null},0],
    ['meeting.attendance',{attendee_name:'Representatives of Counsel A',attendee_role:null},1],
    ['entity.alias',{entity_name:'Counsel A LLP',alias:'Counsel A'},0]];
  const records=defs.map(([concept_id,value],i)=>{
    const record_ref={record_id:'candidate:'+i,concept_id,record_kind:'DRAFT_PROPOSAL',occurrence_id:'event'+i,selected_revision_id:'revision'+i};
    return {record_ref,record:{...record_ref,value},selected_evidence_span_ids:['span'+i],
      checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}};
  });
  const fact_account=seal('combined-fact-account',{source_account_id:contentId('ordinary-chronological-account',source_account),
    source_binding:{document_id:'document',canonical_sha256:sha(canonical_bytes),background_range:{start_byte:0,end_byte:canonical_bytes.length,
      text_sha256:sha(canonical_bytes),source_unit_ids:source_units.map(unit=>unit.source_unit_id)}},records,
    evidence_catalog:defs.map((def,i)=>({...source_units[def[2]],quotation:source_units[def[2]].text,evidence_span_id:'span'+i}))},'account_id');
  const link={adviser_record_ref:records[0].record_ref,attendance_record_ref:records[1].record_ref,alias_record_refs:[records[2].record_ref],
    references:records.map(row=>({record_ref:row.record_ref,evidence_span_ids:row.selected_evidence_span_ids})),
    source_assessment:{state:'SUPPORTED_PROPOSED',method:'AGENT_SOURCE_COMPARISON',
      rationale:'The source defines Counsel A as Counsel A LLP and separately reports representatives of Counsel A present. This links attendance to the firm, not appointment timing.',
      human_review:'NOT_REVIEWED',provider_call:null}};
  return {basis:{source_account,fact_account},links:[link],source_units,canonical_bytes};
}
test('source-checked identity links preserve exact references and do not change ownership or client fields',()=>{
  const input=fixture(),before=structuredClone(input.basis),result=create(input);
  assert.deepEqual(validate({...input.basis,identity_links:result}),result.links);
  assert.deepEqual(input.basis,before);assert.equal(result.fact_acceptance,false);assert.equal(result.human_review,'NOT_REVIEWED');
  assert.equal(result.links[0].source_assessment.provider_call,null);assert(!Object.hasOwn(result.links[0],'client'));
});
test('changed canonical source, substituted passage and wrong quotation are refused',()=>{
  const changed=fixture();changed.canonical_bytes[0]=88;assert.throws(()=>create(changed),/SOURCE_INVALID/);
  const substituted=fixture();substituted.source_units[0].text='Different';assert.throws(()=>create(substituted),/SOURCE_EVIDENCE_INVALID/);
  const quoted=fixture();quoted.basis.fact_account.evidence_catalog[0].quotation='Different';
  quoted.basis.fact_account=seal('combined-fact-account',quoted.basis.fact_account,'account_id');
  assert.throws(()=>create(quoted),/SOURCE_EVIDENCE_INVALID/);
});
test('stale selected references, missing endpoint proof and foreign alias identities are refused',()=>{
  const stale=fixture();stale.links[0].attendance_record_ref=structuredClone(stale.links[0].attendance_record_ref);
  stale.links[0].attendance_record_ref.selected_revision_id='other';assert.throws(()=>create(stale),/REFERENCE/);
  const missing=fixture();missing.links[0].references.pop();assert.throws(()=>create(missing),/REFERENCE_INVALID/);
  const alias=fixture();alias.basis.fact_account.records[2].record.value.entity_name='Other firm';
  alias.basis.fact_account=seal('combined-fact-account',alias.basis.fact_account,'account_id');assert.throws(()=>create(alias),/ALIAS_INVALID/);
});
test('held records and invented acceptance cannot enter an identity link',()=>{
  const held=fixture();held.basis.fact_account.records[1].checks.model.state='UNRESOLVED';
  held.basis.fact_account=seal('combined-fact-account',held.basis.fact_account,'account_id');assert.throws(()=>create(held),/RECORD_HELD/);
  for(const patch of [{human_review:'ACCEPTED'},{provider_call:'invented'},{state:'ACCEPTED'}]){
    const input=fixture();Object.assign(input.links[0].source_assessment,patch);assert.throws(()=>create(input),/ASSESSMENT_INVALID/);
  }
});
test('link and account hashes bind every source assessment and selected endpoint',()=>{
  const input=fixture(),result=create(input),changed=structuredClone(result);
  changed.links[0].source_assessment.rationale='Other';assert.throws(()=>validate({...input.basis,identity_links:changed}),/BINDING_INVALID/);
  const resealed=seal('combined-adviser-identity-links',changed,'identity_links_id');
  assert.throws(()=>validate({...input.basis,identity_links:resealed}),/LINK_INVALID/);
  const wrong=structuredClone(result);wrong.source_account_id='other';assert.throws(()=>validate({...input.basis,identity_links:seal('combined-adviser-identity-links',wrong,'identity_links_id')}),/BINDING_INVALID/);
});
