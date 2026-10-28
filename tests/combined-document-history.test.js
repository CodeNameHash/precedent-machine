'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {fixture,id,seal}=require('./helpers/combined-event-detail-fixture');
const {createCombinedLawyerReadingDraft}=require('../lib/server/combined-lawyer-reading-draft');
const {documentAdviserIdentityLabels}=require('../lib/server/combined-lawyer-reading-draft');
const {createReviewedDocumentHistory:create,validateReviewedDocumentHistory:validate,applyReviewedDocumentHistory:apply}=require('../lib/server/combined-reading-classifications');
const taleoConfig=path.resolve(__dirname,'../.extract-runs/taleo-document-history-config-20261019.json');
test('corrected Taleo document history joins exact negotiation claims without changing records or event ownership',
 {skip:!fs.existsSync(taleoConfig)},async()=>{
  const config=JSON.parse(fs.readFileSync(taleoConfig)),original=JSON.parse(fs.readFileSync(config.basis_file));
  const directory=fs.mkdtempSync(path.resolve(__dirname,'../.extract-runs/document-history-test-'));
  const prepare=require('../scripts/experiments/prepare-reviewed-document-history.cjs').prepare;
  const destination=path.join(directory,'result'),result=await prepare({...config,destination});
  const saved=JSON.parse(fs.readFileSync(path.join(destination,'basis.json')));
  assert.deepEqual(saved.fact_account,original.fact_account);assert.deepEqual(saved.event_account,original.event_account);
  assert.equal(Object.hasOwn(saved,'draft_correction_input'),false);
  assert.equal(result.reading.draft.events.length,61);
  assert.equal(saved.layout.views.documents.length,4);
  const merger=saved.layout.views.documents.find(r=>r.title_record_id==='candidate:7bd667a02cca3464edba0414fad803856bfba55f1a0afcdc09ad9bae003166b6');
  assert.equal(merger.history_links.length,2);assert.equal(merger.claim_ids.length,4);
  await assert.rejects(prepare({...config,destination}));
 });
function history(basis,title_record_id,claim_ids){
  const records=new Map(basis.fact_account.records.map(row=>[row.record_ref.record_id,row]));
  const claims=new Map(basis.event_account.events.flatMap(event=>event.claims.map(claim=>[claim.claim_id,claim])));
  const identity=records.get(title_record_id);
  return {title_record_ref:identity.record_ref,title_claim_id:null,claim_reviews:claim_ids.map(claim_id=>{
    const claim=claims.get(claim_id),references=new Map(claim.references.map(ref=>[ref.record_ref.record_id,structuredClone(ref)]));
    references.set(title_record_id,{record_ref:identity.record_ref,evidence_span_ids:identity.selected_evidence_span_ids});
    return {claim_id,references:[...references.values()],state:'SUPPORTED_PROPOSED',
      rationale:'The complete source identifies this document history and supports each referenced contribution, retaining initial versus agreed terms and draft exchange versus execution.'};
  })};
}
function review(basis,histories){return seal('combined-document-history-review',{schema:'combined-document-history-review/1',
  fact_account_id:basis.fact_account.account_id,source_account_id:basis.fact_account.source_account_id,
  event_account_id:basis.event_account.event_account_id,source_binding:basis.fact_account.source_binding,histories,
  reviewer_kind:'AGENT_SOURCE_REVIEW',human_review:'NOT_REVIEWED',fact_acceptance:false},'review_id');}
test('reviewed redundant document rows remain in event detail while the retained row stays in Documents',()=>{
  const basis=fixture({documents:true});
  const event=basis.event_account.events[1],omitted=event.claims[0];
  const retained={...structuredClone(omitted),text:'Revised consideration, with changed conditions.'};
  retained.claim_id=contentId('combined-event-claim',{fact_account_id:retained.fact_account_id,membership_id:retained.membership_id,text:retained.text,references:retained.references});
  event.claims.push(retained);event.presentation.displayable_claim_ids.push(retained.claim_id);
  basis.event_account=seal('combined-event-account',basis.event_account,'event_account_id');
  basis.layout.event_account_id=basis.event_account.event_account_id;
  basis.layout.events[1].claims.push({claim_id:retained.claim_id,detail_section:'terms',card_role:'NONE',term_label:null});
  basis.layout=seal('combined-lawyer-reading-layout',basis.layout,'layout_id');
  const selected=history(basis,id('candidate',2),[omitted.claim_id,retained.claim_id]);
  selected.redundant_claims=[{claim_id:omitted.claim_id,retained_claim_ids:[retained.claim_id],rationale:'The retained detailed row states the same document information. Both exact original rows remain in the event detail.'}];
  const reading=createCombinedLawyerReadingDraft(basis),before=structuredClone(basis);
  const result=apply({basis,reading,review:review(basis,[selected])});
  assert.deepEqual(result.basis.layout.views.documents[0].claim_ids,[retained.claim_id]);
  assert.deepEqual(result.reading.draft,reading.draft);
  assert.deepEqual(basis,before);
  for(const change of [
    h=>{h.redundant_claims[0].retained_claim_ids=[omitted.claim_id];},
    h=>{h.redundant_claims[0].retained_claim_ids=[id('combined-event-claim',999)];},
    h=>{h.redundant_claims[0].rationale='';},
    h=>{h.redundant_claims.push(structuredClone(h.redundant_claims[0]));},
    h=>{h.redundant_claims.push({claim_id:retained.claim_id,retained_claim_ids:[omitted.claim_id],rationale:'Circular coverage is not retained coverage.'});},
    h=>{h.claim_reviews.push(...history(basis,id('candidate',2),[event.claims[1].claim_id]).claim_reviews);h.redundant_claims[0].retained_claim_ids=[event.claims[1].claim_id];},
    h=>{h.claim_reviews.push(...history(basis,id('candidate',2),[basis.event_account.events[0].claims[0].claim_id]).claim_reviews);h.redundant_claims[0].retained_claim_ids=[basis.event_account.events[0].claims[0].claim_id];}
  ]){
    const changed=structuredClone(selected);change(changed);
    assert.throws(()=>apply({basis,reading,review:review(basis,[changed])}),/DOCUMENT_HISTORY_REDUNDANCY/);
  }
});
test('document party labels bind exact selected identity and document fields',()=>{
  const basis=fixture({documents:true}),reading=createCombinedLawyerReadingDraft(basis);
  const selected=history(basis,id('candidate',2),[basis.event_account.events[1].claims[0].claim_id]);
  const endpoint=(n,field)=>{const row=basis.fact_account.records.find(row=>row.record_ref.record_id===id('candidate',n));
    return {record_ref:structuredClone(row.record_ref),field,expected_value:row.record.value[field],evidence_span_ids:row.selected_evidence_span_ids};};
  selected.party_identity={label:'Party 1',references:[endpoint(2,'actors'),endpoint(3,'position_owner')],rationale:'The source identifies these documents and this party.'};
  const result=apply({basis,reading,review:review(basis,[selected])});
  assert.deepEqual(result.reading.viewSelections.documents[0].identity_labels,[{record_id:selected.claim_reviews[0].claim_id,label:'Party 1'}]);
  assert.deepEqual(result.reading.draft,reading.draft);
  for(const change of [p=>{p.label='Party 2';},p=>{p.references.shift();},p=>{p.references.pop();},
    p=>{p.references[0].expected_value=['Unrelated counsel'];},p=>{p.references[0].evidence_span_ids=[];},
    p=>{p.references[0].record_ref.selected_revision_id='stale';},p=>{p.rationale='';}]){
    const changed=structuredClone(selected);change(changed.party_identity);
    assert.throws(()=>validate({basis,review:review(basis,[changed])}),/DOCUMENT_HISTORY_PARTY_INVALID/);
  }
});
test('explicit document timing uses the checked document field, not the owning activity date',()=>{
  const basis=fixture({documents:true}),reading=createCombinedLawyerReadingDraft(basis);
  const h=history(basis,id('candidate',2),[basis.event_account.events[1].claims[0].claim_id]);
  const reference=h.claim_reviews[0].references.find(row=>row.record_ref.record_id===id('candidate',2));
  h.claim_reviews[0].date_reference={...structuredClone(reference),field:'event_date',expected_value:'2025-09-10',purpose:'DOCUMENTATION'};
  const result=apply({basis,reading,review:review(basis,[h])});
  assert.deepEqual(result.reading.viewSelections.documents[0].document_dates,[{
    record_id:h.claim_reviews[0].claim_id,label:'2025-09-10',purpose:'DOCUMENTATION',
    record_ref:reference.record_ref,field:'event_date',evidence_span_ids:reference.evidence_span_ids,source_units:[1]
  }]);
  assert.deepEqual(result.reading.draft.events,reading.draft.events);
  assert.deepEqual(result.basis.fact_account,basis.fact_account);
  for(const change of [x=>{x.expected_value='2025-09-21';},x=>{x.field='engagement_date';},
    x=>{x.record_ref.selected_revision_id='foreign';},x=>{x.evidence_span_ids=[];},x=>{x.purpose='EXECUTION';}]){
    const altered=structuredClone(h);change(altered.claim_reviews[0].date_reference);
    assert.throws(()=>validate({basis,review:review(basis,[altered])}),/DOCUMENT_HISTORY_DATE_INVALID/);
  }
  const held=structuredClone(basis);held.fact_account.records[1].checks.model.state='CONFLICTING';
  held.fact_account=seal('combined-fact-account',held.fact_account,'account_id');
  held.event_account.fact_account_id=held.fact_account.account_id;
  held.event_account=seal('combined-event-account',held.event_account,'event_account_id');
  assert.throws(()=>validate({basis:held,review:review(held,[h])}),/DOCUMENT_HISTORY_IDENTITY_INVALID/);
  const issues=require('../lib/storylines/lawyer-reading-selections').inspectViewSelections;
  assert.deepEqual(issues(result.reading.viewSelections,result.reading.draft,result.reading.revision),[]);
  const foreign=structuredClone(result.reading.viewSelections);foreign.documents[0].document_dates[0].source_units=[999];
  assert(issues(foreign,result.reading.draft,result.reading.revision).some(message=>message.includes('document date')));
});
test('actual separate letters gain only checked documentation dates in an unselected successor',{
  skip:!fs.existsSync(path.join(__dirname,'../.extract-runs/combined-document-date-review-20260914/prepare.cjs'))
},()=>{
  const result=require('../.extract-runs/combined-document-date-review-20260914/prepare.cjs').prepare();
  assert.equal(result.parent_revision,'86279ff10eaccaa57d9062510a41d48878052768814b66eb5d6d67850a8e582a');
  const dates=result.reading.viewSelections.documents.flatMap(row=>row.document_dates||[]);
  assert.equal(dates.length,2);assert(dates.every(row=>row.purpose==='DOCUMENTATION'&&row.label==='2025-09-21'));
  assert(dates.every(row=>row.field==='event_date'&&row.source_units.length===1&&row.source_units[0]===7));
  assert.equal(result.provider_calls,0);assert.equal(result.receipt.changed_event_memberships,0);
  assert.equal(result.receipt.changed_fact_records,0);assert.equal(result.receipt.changed_event_claims,0);
});
test('document adviser labels use one exact safe identity, never multiple or held identities',()=>{
  const reference=id=>({record_ref:{record_id:id,concept_id:'adviser.engagement'}});
  const claims=[{claim_id:'letter-1',references:[reference('adviser-1')]},{claim_id:'multiple',references:[reference('adviser-1'),reference('adviser-2')]}];
  const safe=new Map([['adviser-1',{safe_value:{adviser:'Goldman Sachs'},held_fields:[]}]]);
  assert.deepEqual(documentAdviserIdentityLabels(claims,safe),[{record_id:'letter-1',label:'Goldman Sachs'}]);
  safe.get('adviser-1').held_fields=[{field:'adviser',state:'CONFLICTING'}];assert.deepEqual(documentAdviserIdentityLabels(claims,safe),[]);
  safe.get('adviser-1').held_fields=[{field:'concept_id',state:'CONFLICTING'}];assert.deepEqual(documentAdviserIdentityLabels(claims,safe),[]);
});
test('multi-reference claims require exact evidence for every contribution plus document identity',()=>{
  const basis=fixture({documents:true}),claim=basis.event_account.events[1].claims[2],h=history(basis,id('candidate',2),[claim.claim_id]);
  assert.equal(validate({basis,review:review(basis,[h])}).length,1);
  const missing=structuredClone(h);missing.claim_reviews[0].references.pop();
  assert.throws(()=>validate({basis,review:review(basis,[missing])}),/EVIDENCE_INVALID/);
  const changed=structuredClone(h);changed.claim_reviews[0].references[0].record_ref.selected_revision_id='other';
  assert.throws(()=>validate({basis,review:review(basis,[changed])}),/EVIDENCE_INVALID/);
  const foreign=structuredClone(h);foreign.claim_reviews[0].references[0].evidence_span_ids=['foreign'];
  assert.throws(()=>validate({basis,review:review(basis,[foreign])}),/EVIDENCE_INVALID/);
});
test('proposals and target counterproposals cannot become document identities',()=>{
  for(const basis of [fixture(),fixture({currentCounterproposal:true})]){
    const claim=basis.event_account.events[1].claims[0];
    assert.throws(()=>validate({basis,review:review(basis,[history(basis,id('candidate',2),[claim.claim_id])])}),/IDENTITY_INVALID/);
  }
});
test('reviewed agreement exchanges remain document history when owned by a proposal event',{
  skip:!fs.existsSync(path.join(__dirname,'../.extract-runs/secureworks-product-chart-20261018/basis.json'))
},()=>{
  const basis=JSON.parse(fs.readFileSync(path.join(__dirname,'../.extract-runs/secureworks-product-chart-20261018/basis.json')));
  const identity=basis.fact_account.records.find(row=>row.record_ref.record_id.startsWith('candidate:f3c06178'));
  const claims=['e366896c','d73c12bc'].map(prefix=>basis.event_account.events.flatMap(row=>row.claims)
    .find(row=>row.claim_id.startsWith('combined-event-claim:'+prefix)));
  assert(identity);assert(claims.every(Boolean));
  for(const claim of claims){
    const owner=basis.event_account.events.find(row=>row.claims.some(item=>item.claim_id===claim.claim_id));
    assert.equal(basis.layout.events.find(row=>row.event_id===owner.event_id).kind,'PROPOSAL');
  }
  const h=history(basis,identity.record_ref.record_id,claims.map(row=>row.claim_id));
  const reading=createCombinedLawyerReadingDraft(basis),result=apply({basis,reading,review:review(basis,[h])});
  const before=reading.viewSelections.documents.find(row=>row.record_ids.some(id=>
    basis.layout.views.documents.find(item=>item.title_record_id===identity.record_ref.record_id).claim_ids.includes(id)));
  const after=result.reading.viewSelections.documents.find(row=>row.record_ids.includes(claims[0].claim_id));
  assert.equal(before.record_ids.length,8);assert.equal(after.record_ids.length,10);
  assert(before.record_ids.every(id=>after.record_ids.includes(id)));
  assert.deepEqual(result.basis.fact_account,basis.fact_account);
  assert.deepEqual(result.basis.event_account,basis.event_account);
  assert.deepEqual(result.reading.draft.events,reading.draft.events);
  const missing=structuredClone(result.basis);missing.document_history_reviews.pop();
  assert.throws(()=>createCombinedLawyerReadingDraft(missing),/DOCUMENT_VIEW_INVALID/);
});
test('application changes only document selection and preserves exact original records and detail IDs',()=>{
  const basis=fixture({documents:true}),reading=createCombinedLawyerReadingDraft(basis),before=structuredClone(basis);
  const selected=history(basis,id('candidate',2),basis.event_account.events[1].claims.map(row=>row.claim_id));
  const proof=review(basis,[selected]),result=apply({basis,reading,review:proof});
  assert.deepEqual(result.basis.fact_account,before.fact_account);assert.deepEqual(result.basis.event_account,before.event_account);
  assert.deepEqual(result.reading.draft.events,reading.draft.events);assert.deepEqual(basis,before);
  assert.equal(result.reading.viewSelections.documents.length,1);assert.equal(result.receipt.changed_event_claims,0);
  assert.throws(()=>createCombinedLawyerReadingDraft({...result.basis,document_history_reviews:[]}),/DOCUMENT_VIEW_INVALID/);
  assert.throws(()=>apply({basis:result.basis,reading:result.reading,review:proof}),/ALREADY_APPLIED/);
});
test('changed meaning and invented source acceptance are refused',()=>{
  const basis=fixture({documents:true}),proof=review(basis,[history(basis,id('candidate',1),[basis.event_account.events[0].claims[0].claim_id])]);
  const falseAcceptance=structuredClone(proof);falseAcceptance.human_review='ACCEPTED';
  assert.throws(()=>validate({basis,review:seal('combined-document-history-review',falseAcceptance,'review_id')}),/REVIEW_INVALID/);
  const changed=structuredClone(basis);changed.event_account.events[0].claims[0].text='Signed and paid.';
  changed.event_account=seal('combined-event-account',changed.event_account,'event_account_id');
  assert.throws(()=>validate({basis:changed,review:proof}),/CLAIM_INVALID/);
});
const directory=path.join(__dirname,'../.extract-runs/combined-account-summary-baseline-20260914');
const present=fs.existsSync(path.join(directory,'basis.json'));
test('source-statement support preserves held fields and binds the exact original claim and assessments',{
  skip:!fs.existsSync(path.join(__dirname,'../.extract-runs/combined-document-coverage-20261017/prepare.cjs'))
},()=>{
  const {input}=require('../.extract-runs/combined-board-topics-20261017/prepare.cjs').prepare();
  const result=require('../.extract-runs/combined-document-coverage-20261017/prepare.cjs').prepare();
  assert.deepEqual(result.basis.semantic_review,input.basis.semantic_review);
  assert.deepEqual(result.basis.fact_account,input.basis.fact_account);
  assert.deepEqual(result.basis.event_account,input.basis.event_account);
  assert.equal(validate({basis:result.basis,review:result.review}).length,1);
  const mutate=change=>{const altered=structuredClone(result.review);change(altered.histories[0].claim_reviews[0]);
    return seal('combined-document-history-review',altered,'review_id');};
  for(const change of [row=>{delete row.source_statement_support;},
    row=>{row.source_statement_support.claim.text='BofA was paid $10 million.';},
    row=>{row.source_statement_support.semantic_review_id='foreign';},
    row=>{row.source_statement_support.held_assessments.pop();},
    row=>{row.references[0].record_ref.selected_revision_id='foreign';},
    row=>{row.references[0].evidence_span_ids=['foreign'];}])
    assert.throws(()=>validate({basis:input.basis,review:mutate(change)}),/DOCUMENT_HISTORY_(?:SOURCE_STATEMENT|EVIDENCE)_INVALID/);
  const missing=structuredClone(result.basis);missing.document_history_reviews=missing.document_history_reviews.filter(row=>row.review_id!==result.review.review_id);
  assert.throws(()=>createCombinedLawyerReadingDraft(missing),/DOCUMENT_VIEW_INVALID/);
});
function actual(){
  const basis=JSON.parse(fs.readFileSync(path.join(directory,'basis.json'),'utf8'));
  const source_units=JSON.parse(fs.readFileSync(path.join(__dirname,'../.extract-runs/extraction-full-background-20260913/inputs.json'),'utf8')).source_units;
  const canonical_bytes=require('../lib/storylines/local-source-bundle').loadLocalSourceBundle({directory:path.join(__dirname,'../.extract-runs/combined-product-metsera-20260913')}).readCanonicalBytes();
  const selected=['68b218c3','31fbf705','4b488f96','95da2f39','a591723e','7254848f'].map(prefix=>{
    const claims=basis.event_account.events.flatMap(row=>row.claims).filter(claim=>claim.claim_id.startsWith('combined-event-claim:'+prefix));
    assert.equal(claims.length,1);return claims[0].claim_id;
  });
  const identity=basis.fact_account.records.find(row=>row.record_ref.record_id.startsWith('candidate:cefb79b55887'));
  return {basis,source_units,canonical_bytes,histories:[history(basis,identity.record_ref.record_id,selected)]};
}
test('actual source69/82 proof keeps initial and agreed provisions in one collective history without signing invention',{skip:!present},()=>{
  const input=actual(),reading=createCombinedLawyerReadingDraft(input.basis),proof=create(input),result=apply({...input,reading,review:proof.review});
  assert.equal(result.reading.viewSelections.documents.length,1);assert.equal(result.reading.viewSelections.documents[0].record_ids.length,6);
  const ids=new Set(result.reading.viewSelections.documents[0].record_ids),rows=result.reading.draft.events.flatMap(event=>Object.values(event.detail).flat()).filter(row=>ids.has(row.id));
  assert.match(rows.map(row=>row.text).join(' '),/initial positions, not disclosed agreed outcomes/);
  assert.match(rows.map(row=>row.text).join(' '),/exceptions and provisions under which the commitment would cease/);
  assert.match(rows.map(row=>row.text).join(' '),/final exceptions cannot be identified as regulatory exceptions/);
  assert.deepEqual(result.basis.event_account,input.basis.event_account);
  const bad={...input,source_units:structuredClone(input.source_units)};bad.source_units[69].text='Different source.';
  assert.throws(()=>create(bad),/SOURCE_EVIDENCE_INVALID/);
});
test('a document history survives initial-payload validation and exact event detail reopening',{skip:!present},async()=>{
  const input=actual(),reading=createCombinedLawyerReadingDraft(input.basis),proof=create(input),result=apply({...input,reading,review:proof.review});
  const body={schema:'storylines-combined-lawyer-reading-preview/1.0.0',source_account_id:result.reading.source_account_id,
    fact_account_id:result.reading.fact_account_id,event_account_id:result.reading.event_account_id,source_index_id:result.reading.source_index_id,
    layout_id:result.reading.layout_id,revision:result.reading.revision,draft:result.reading.draft,viewSelections:result.reading.viewSelections,
    sourceUnits:input.source_units.map(({index,text})=>({index,text}))};
  const preview={sourceMode:'shared',sourceAccountId:body.source_account_id,factAccountId:body.fact_account_id,eventAccountId:body.event_account_id,
    sourceIndexId:body.source_index_id,layoutId:body.layout_id,revision:body.revision,draft:body.draft,viewSelections:body.viewSelections,
    sourceUnits:body.sourceUnits,previewId:contentId('combined-lawyer-reading-preview',body)};
  const prepared=require('../lib/server/lawyer-reading-prepared-detail').createBoundSharedEventDetails({preview,basis:result.basis});
  const event=result.reading.draft.events.find(event=>Object.values(event.detail).flat().some(row=>row.id===body.viewSelections.documents[0].record_ids[0]));
  const response=await require('../lib/server/lawyer-reading-demand').runLawyerReadingDemand({mode:'events',revision:preview.revision,preview_id:preview.previewId,event_id:event.id},
    {loadPreview:async()=>preview,loadPreparedDetail:async()=>prepared});
  assert.equal(response.events[0].id,event.id);assert.equal(response.events[0].preparedDetail.binding.reading_revision,preview.revision);
  assert.deepEqual(require('../lib/storylines/lawyer-reading-selections').inspectViewSelections(body.viewSelections,body.draft,body.revision),[]);
});
