'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {permitsTitleOnlyProposal,isTitleOnlyProposalDraft}=require('../lib/storylines/title-only-unpriced-proposal');
const directory=path.resolve(__dirname,'../.extract-runs/jnj-cougar-reading-sol-20261101-batch-0');
const available=fs.existsSync(path.join(directory,'generation.result.json'));
function fixture(){
  const request=JSON.parse(fs.readFileSync(path.join(directory,'request.json'))),output=JSON.parse(fs.readFileSync(path.join(directory,'generation.result.json'))).output;
  const proposed=output.proposed_claims.find(e=>e.title.text==='Bidder A submits non-binding indication');
  const event=request.events.find(e=>e.event_id===proposed.event_id),record=request.records.find(r=>r.record_ref.record_id===event.anchor.record_ref.record_id);
  const input={event,title:proposed.title.text,identity:{record_ref:record.record_ref,record:{value:record.value}},placements:[
    {claim:proposed.title,card_role:'NONE',detail_section:'discussion',source_units:[12]},
    {claim:proposed.detail.terms[0],card_role:'NONE',detail_section:'terms',source_units:[12]}]};
  const draft={id:event.event_id,card:{kind:'proposal',title:input.title,party:'Bidder A',terms:[]},card_sources:{title:[12],party:[12]},
    detail:{terms:[{text:proposed.detail.terms[0].text,source_units:[12]}]}};
  return {input,draft};
}
test('the exact unpriced non-binding proposal retains sourced detail without inventing summary',{skip:!available},()=>{
  const {input,draft}=fixture();assert(permitsTitleOnlyProposal(input));assert(isTitleOnlyProposalDraft(draft));
});
test('title-only proposal refuses priced facts, other identity, missing detail and altered source',{skip:!available},()=>{
  for(const mutate of [x=>x.identity.record.value.consideration='$43',x=>x.event.event_id='other',x=>x.identity.record_ref.record_id='other',
    x=>x.identity.record.value.source_binding_characterisation='binding offer',x=>x.placements.pop(),
    x=>x.placements[1].detail_visibility='SUPPRESSED_BY_REVIEW',x=>x.placements[1].source_units=[15],
    x=>x.placements[1].claim.references[0].evidence_span_ids=['other'],x=>x.placements[1].claim.text='Priced offer']){
    const {input}=fixture();mutate(input);assert(!permitsTitleOnlyProposal(input));
  }
  for(const mutate of [x=>x.id='other',x=>x.card.title='Priced offer',x=>x.detail.terms=[],x=>x.card_sources.party=[15]]){
    const {draft}=fixture();mutate(draft);assert(!isTitleOnlyProposalDraft(draft));
  }
});
