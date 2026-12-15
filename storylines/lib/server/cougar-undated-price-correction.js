'use strict';
const assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentId}=require('../storylines/phase0-analysis');
const sha=value=>createHash('sha256').update(Buffer.isBuffer(value)?value:JSON.stringify(value)).digest('hex');
const seal=(value,key,kind)=>{delete value[key];value[key]=contentId(kind,value);return value;};
const PINS={basis:'6920bcd6cbd3c02371d78cbb6ae76c067f8fe6514564667ac6a5e1d84b1dc1e7',
  reading:'88675e4765ae2e493269953cf865cb4aea1253e108e8560fac1599470ec474b9',
  coverage:'4ec4413d593aaae23b7d87eaa59905488372a9ccd03a6ec2ab744cbf7cd9a685',
  units:'5e408c4b0d81343a08d68b3a5747a19309e13656010ae2bafdefe88abe609140'};
const CASES=[{
  id:'candidate:4828ceee443634c35cbf65527a891e9b69352cd065ea973a85c66eb9f99931b4',
  date:'October 3, 2008',proof:'evidence-span:d522aa31114a2f41612b568efc7fbf8f5556ad76fb696393fe989234d5575034',
  title:'Bidder A proposes stock consideration',
  summary:'$43.00–$50.00 per share in Bidder A stock, without a collar.',
  detail:'Bidder A proposed $43.00 to $50.00 per share, payable in its stock, and would not accept a collar on the value of those shares.',
  limitation:'The price terms are reported later in the source. They are not assigned to the October 3 indication or to a specific date.'
},{
  id:'candidate:1c5f2a6c0e9d51bedfbe5aa927e35e94b1b3604fe43854eb8d2db6f87b233534',
  date:'October 22, 2008 through December 19, 2008',proof:'evidence-span:8497774b4092f5460d7b38f86f95436d8e028cfa67d8fb041bff7025398d4286',
  title:'Bidder B proposes $28 cash',summary:'$28.00 per share in cash.',
  detail:'Bidder B proposed a purchase price of $28.00 per share in cash.',
  limitation:'The source reports this price in the opening process, but does not expressly date Bidder B’s proposal. No date or range is assigned.'
}];
function applyCorrection({basis:parent,reading:parentReading,coverage:priorCoverage,units,canonical_bytes}){
  for(const [key,value] of Object.entries({basis:parent,reading:parentReading,coverage:priorCoverage,units}))assert.equal(sha(value),PINS[key],`UNAPPROVED_COUGAR_${key}`);
  assert.equal(sha(canonical_bytes),parent.fact_account.source_binding.canonical_sha256);
  const basis=structuredClone(parent),coverage=structuredClone(priorCoverage),facts=basis.fact_account,source=basis.source_account;
  const changes=[];
  for(const item of CASES){
    const fact=facts.records.find(r=>r.record_ref.record_id===item.id),row=coverage.records.find(r=>r.record_ref.record_id===item.id);
    assert.equal(row.state,'UNRESOLVED_HELD');assert.equal(fact.record.value.proposal_date,item.date);
    const proof=facts.evidence_catalog.find(e=>e.evidence_span_id===item.proof);
    assert.equal(proof.source_unit_id,units[20].source_unit_id);assert(fact.selected_evidence_span_ids.includes(item.proof));
    assert.equal(canonical_bytes.subarray(proof.start_byte,proof.end_byte).toString(),proof.quotation);
    assert(!basis.event_account.events.some(e=>e.members.some(m=>m.record_ref.record_id===item.id)));
    const before=structuredClone(fact),prior=structuredClone(row);
    fact.record.value.proposal_date=null;
    fact.record_ref.selected_revision_id=contentId('revision',{original:before.record_ref,field:'proposal_date',replacement:null,source_proof:proof});
    fact.record.selected_revision_id=fact.record_ref.selected_revision_id;fact.history_reference.record_ref=structuredClone(fact.record_ref);
    let found=0;
    for(const list of [source.dated_occurrences,source.uncertain_occurrences])for(const occurrence of list){
      const index=occurrence.records.findIndex(r=>r.record_id===item.id);if(index<0)continue;
      assert.equal(occurrence.records.length,1);occurrence.records[index]=structuredClone(fact.record);
      occurrence.timing={state:'UNSTATED',field:'proposal_date',label:'Exact timing not stated',sort_key:null};found++;
    }
    assert.equal(found,1);
    row.record_ref=structuredClone(fact.record_ref);row.state='OWNED';row.owner_event_id=fact.record_ref.occurrence_id;row.reason=item.limitation;
    row.field_holds=[{field:'proposal_date',reason:prior.reason,original_value:item.date}];
    row.outcome={...row.outcome,record_ref:structuredClone(fact.record_ref),disposition:'SEPARATE',review_state:'SUPPORTED',reason:item.limitation};
    changes.push({original_fact:before,original_coverage:prior,replacement_ref:structuredClone(fact.record_ref),field:'proposal_date',replacement:null,proof});
  }
  const newlyUncertain=source.dated_occurrences.filter(o=>o.timing.state==='UNSTATED');
  source.dated_occurrences=source.dated_occurrences.filter(o=>o.timing.state!=='UNSTATED');source.uncertain_occurrences.push(...newlyUncertain);
  const correctionBody={schema:'cougar-undated-price-correction/1',parent_pins:PINS,source_unit_index:20,changes,
    original_grouping_binding:parent.reviewed_grouping_binding,changed_selected_fields:2,changed_prices:0,changed_original_files:0,
    human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  const receipt={...correctionBody,correction_id:contentId('cougar-undated-price-correction',correctionBody)};
  source.undated_price_correction_id=receipt.correction_id;
  facts.source_account_id=contentId('ordinary-chronological-account',source);
  for(const fact of facts.records)fact.history_reference.source_account_id=facts.source_account_id;
  seal(facts,'account_id','combined-fact-account');
  const claimMap=new Map();
  for(const event of basis.event_account.events){
    for(const link of event.membership_links||[]){link.fact_account_id=facts.account_id;
      link.link_id=contentId('combined-event-membership-link',{fact_account_id:link.fact_account_id,anchor:link.anchor,member:link.member,relation:link.relation});}
    const memberBody={fact_account_id:facts.account_id,event_id:event.event_id,anchor:event.anchor,members:event.members,context:event.context,
      ...(event.membership_links?.length?{membership_link_ids:event.membership_links.map(l=>l.link_id).sort()}:{})};
    event.membership_id=contentId('combined-event-membership',memberBody);
    for(const claim of event.claims){const old=claim.claim_id;claim.fact_account_id=facts.account_id;claim.membership_id=event.membership_id;
      claim.claim_id=contentId('combined-event-claim',{fact_account_id:claim.fact_account_id,membership_id:claim.membership_id,text:claim.text,references:claim.references});claimMap.set(old,claim.claim_id);}
    for(const key of ['displayable_claim_ids','held_claim_ids'])event.presentation[key]=event.presentation[key].map(id=>claimMap.get(id));
  }
  for(const layout of basis.layout.events){layout.title_claim_id=claimMap.get(layout.title_claim_id);for(const placement of layout.claims)placement.claim_id=claimMap.get(placement.claim_id);}
  const drafts=CASES.map(item=>{const fact=facts.records.find(r=>r.record_ref.record_id===item.id),anchor={record_ref:fact.record_ref,evidence_span_ids:[item.proof]};
    return {anchor,members:[],context:[],claims:[item.title,item.summary,item.detail].map(text=>({text,references:[anchor]}))};});
  const added=require('./combined-event-account').createCombinedEventAccount({fact_account:facts,source_account:source,
    event_draft:{fact_account_id:facts.account_id,events:drafts},pending_record_ids:facts.records.filter(r=>!CASES.some(c=>c.id===r.record_ref.record_id)).map(r=>r.record_ref.record_id)});
  for(const event of added.events){
    const item=CASES.find(c=>c.id===event.anchor.record_ref.record_id);basis.event_account.events.push(event);
    basis.layout.events.push({event_id:event.event_id,kind:'PROPOSAL',title_record_id:item.id,title_claim_id:event.claims[0].claim_id,
      identity_record_ids:[item.id],claims:event.claims.map((c,n)=>({detail_section:n===0?'discussion':'terms',card_role:n===1?'PROPOSAL_TERM':'NONE',term_label:n===1?'CONSIDERATION':null,claim_id:c.claim_id})),relationships:[],
      reading_limitations:[item.limitation,...(item===CASES[1]?["The six other buyers’ approximately $22–$52 per-share range is an aggregate. It is not assigned to Bidder B or to individual unnamed bidders."]:[])]});
  }
  basis.event_account.fact_account_id=facts.account_id;
  basis.event_account.unassigned_fact_refs=basis.event_account.unassigned_fact_refs.filter(r=>!CASES.some(c=>c.id===r.record_id));
  seal(basis.event_account,'event_account_id','combined-event-account');
  basis.source_index.fact_account_id=facts.account_id;seal(basis.source_index,'source_index_id','combined-lawyer-reading-source-index');
  Object.assign(basis.reference_limitations,{fact_account_id:facts.account_id,source_account_id:facts.source_account_id});
  for(const row of basis.reference_limitations.items)if(row.related_record_ref&&CASES.some(c=>c.id===row.related_record_ref.record_id))
    row.related_record_ref=structuredClone(facts.records.find(f=>f.record_ref.record_id===row.related_record_ref.record_id).record_ref);
  seal(basis.reference_limitations,'reference_limitations_id','combined-reference-limitations');
  Object.assign(basis.layout,{fact_account_id:facts.account_id,event_account_id:basis.event_account.event_account_id,source_index_id:basis.source_index.source_index_id});seal(basis.layout,'layout_id','combined-lawyer-reading-layout');
  coverage.counts.OWNED+=2;coverage.counts.UNRESOLVED_HELD-=2;coverage.event_count+=2;
  Object.assign(coverage,{fact_account_id:facts.account_id,source_account_id:facts.source_account_id,event_account_id:basis.event_account.event_account_id,undated_price_correction:receipt});
  const binding=basis.reviewed_grouping_binding;Object.assign(binding,{fact_account_id:facts.account_id,source_account_id:facts.source_account_id,event_account_id:basis.event_account.event_account_id,coverage_audit_id:contentId('existing-deal-grouping-coverage',coverage),undated_price_correction_id:receipt.correction_id});
  seal(binding,'binding_id','reviewed-grouping-reading-basis');
  basis.undated_price_correction=receipt;
  const rendered=require('./combined-lawyer-reading-draft').createCombinedLawyerReadingDraft(basis);
  const reading={...parentReading,...rendered,event_account:basis.event_account,layout:basis.layout,undated_price_correction:receipt};
  assert.equal(reading.draft.events.length,parentReading.draft.events.length+2);
  return {basis,reading,coverage,units,receipt};
}
function verifyCorrection({parent_basis,parent_reading,parent_coverage,units,canonical_bytes,result}){
  const expected=applyCorrection({basis:parent_basis,reading:parent_reading,coverage:parent_coverage,units,canonical_bytes});assert.deepEqual(result,expected);return true;
}
function verifyAppliedCorrection(basis,coverage=null){
  const pins={fact_account:'c884691282efeeeae6109a8ef98b5ab3847fbea80f76d8ca762683e2e26d62d3',
    source_account:'f746d65ad2d8409d505559b7e30d7605cc60a803ed99fad95d20706c7c124d04',
    event_account:'345aaca63387a01cf34a64d37c5760fbc62358a7828129ad0b44b7969ef5f24c',
    reference_limitations:'cafd3d2a7edf93d346bc69c5fb364d44d870cbca11569178d6cce0bdd1fa02e2',
    undated_price_correction:'2617e4b4da0d521ef48af40febee42191e8cb4140e5b80411b34dac826762d3c'};
  for(const[key,pin]of Object.entries(pins))assert.equal(sha(basis[key]),pin,`COUGAR_PRICE_CORRECTION_${key}_CHANGED`);
  if(coverage)assert.equal(sha(coverage),'bffb3420a355c0eac3c102e1924c8db8db5cdc6146b606b139e778676f87c167');
  return true;
}
function verifyPackageSuccessor({prior,next,basis,coverage}){
  assert.equal(prior.key,'cougar');assert.equal(next.key,'cougar');
  assert.equal(prior.receiptSha256,'f815e529a8427af04c22781ccef00f2e03fdffcaa335644ba681177a8186623c');
  assert.equal(prior.selection.reading_revision,'b93a52030ddfdc477113329ecc5b7f38ec6853086a240f9555a71893ca39f06a');
  assert.equal(next.selection.reading_revision,'e2810026044f855ac88bf8399b35daad852aa3b90fce090a9b5d41b7080a49d7');
  const identity=({reading_revision,...rest})=>rest;assert.deepEqual(identity(prior.selection),identity(next.selection));
  return verifyAppliedCorrection(basis,coverage);
}
module.exports={applyCorrection,verifyCorrection,verifyAppliedCorrection,verifyPackageSuccessor,PINS,CASES,sha};
