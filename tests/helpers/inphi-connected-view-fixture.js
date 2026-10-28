'use strict';
const {createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createCombinedLawyerReadingDraft}=require('../../lib/server/combined-lawyer-reading-draft');
const canonicalBytes=Buffer.from('SourceText');
const sourceSha=createHash('sha256').update(canonicalBytes).digest('hex');
const evidence='evidence-span:'+'c'.repeat(64);
const ref=(record_id,concept_id,unique=false)=>({occurrence_id:'occurrence:'+'d'.repeat(64),concept_id,record_kind:'DRAFT_PROPOSAL',record_id,
  selected_revision_id:'revision:'+(unique?record_id.slice(-64):'b'.repeat(64))});
const record=(record_ref,value)=>({record_ref,record:{value},selected_evidence_span_ids:[evidence],checks:{structural:{state:'PASS'},model:{state:'NOT_CHECKED'},human:{state:'NOT_REVIEWED'}}});
function fixture({adviceClaim=true,aggregate=false,duplicateDocument=false,activityField='actors',proposalAnchor=false,validSnapshot=false}={}){
  const signing=ref('candidate:'+'1'.repeat(64),proposalAnchor?'bid.proposal':'process.signing',validSnapshot),activity=ref('candidate:'+'2'.repeat(64),'contact.event',validSnapshot);
  const engagement=ref('candidate:'+'3'.repeat(64),'adviser.engagement',validSnapshot),advice=ref('candidate:'+'4'.repeat(64),'adviser.advice',validSnapshot);
  const aggregateRef=ref('candidate:'+'5'.repeat(64),'process.aggregate_activity',validSnapshot),duplicate=ref('candidate:'+'6'.repeat(64),'process.signing',validSnapshot);
  const facts=[record(signing,proposalAnchor?{bidder:'Marvell',target:'Inphi',proposal_label:'Marvell proposal'}:
    {agreement_name:'Mutual NDA',signing_date:'2020-10-01',parties:['Inphi','Marvell'],conditions:[]}),
    record(activity,{[activityField]:['actor','sender','recipient','party','position_owner','bidder'].includes(activityField)
      ?(proposalAnchor?'Marvell':'Inphi'):(proposalAnchor?['Inphi','Marvell']:['Inphi','Qatalyst'])}),
    record(engagement,{adviser:'Qatalyst',client:'Inphi',disclosed_role:'financial adviser'}),
    record(advice,{adviser:'Qatalyst',subject:'Transaction'}),record(aggregateRef,{known_participants:['Inphi'],activity_description:'Diligence'})];
  if(duplicateDocument)facts.push(record(duplicate,{agreement_name:'Mutual NDA',signing_date:'2020-10-01',parties:['Inphi','Marvell']}));
  const event_id=signing.occurrence_id,members=[signing,activity,engagement,advice,...(aggregate?[aggregateRef]:[]),...(duplicateDocument?[duplicate]:[])]
    .map(record_ref=>({record_ref,evidence_span_ids:[evidence]}));
  const source_account={schema:'storylines-ordinary-chronological-account/1.0.0',transaction_id:'1'.repeat(64),dated_occurrences:[{occurrence_id:event_id,
    timing:{state:'EXACT_DATE',label:'1 October 2020',sort_key:'2020-10-01'},records:facts.map(row=>({...row.record_ref,value:row.record.value,evidence_span_ids:[evidence]}))}],uncertain_occurrences:[]};
  const source_unit_id='source-unit:'+'9'.repeat(64),snapshotBody={analysis_run_id:'analysis-run:'+'7'.repeat(64),
    source_units:[{source_unit_id,document_id:'document:'+'6'.repeat(64),start_byte:0,end_byte:10,text_sha256:sourceSha,text:'SourceText'}],
    candidates:validSnapshot?facts.map(row=>({candidate_id:row.record_ref.record_id,concept_id:row.record_ref.concept_id,
      producer_model_run_id:'model-run:'+'a'.repeat(64),value:row.record.value,evidence:{evidence_span_id:evidence,start_byte:0,end_byte:10,quotation:'SourceText'},
      document_id:'document:'+'6'.repeat(64),source_unit_id})):[],revisions:validSnapshot?facts.map(row=>({revision_id:row.record_ref.selected_revision_id,
      candidate_id:row.record_ref.record_id,occurrence_id:row.record_ref.occurrence_id,proposed_value:row.record.value,
      producer_model_run_id:'model-run:'+'a'.repeat(64)})):[]},source_origin_snapshot={...snapshotBody,
      analysis_snapshot_id:contentId('analysis-snapshot',snapshotBody)},factBody={schema:'storylines-combined-fact-account/1.0.0',
    source_account_id:contentId('ordinary-chronological-account',source_account),source_binding:{analysis_snapshot_id:validSnapshot
      ?source_origin_snapshot.analysis_snapshot_id:'analysis-snapshot:'+'8'.repeat(64),
      read_scope:{analysis_run_id:'analysis-run:'+'7'.repeat(64)},document_id:'document:'+'6'.repeat(64),canonical_sha256:sourceSha,
      background_range:{start_byte:0,end_byte:10,text_sha256:sourceSha,source_unit_ids:[source_unit_id]}},records:facts,held_records:[],
    evidence_catalog:[{evidence_span_id:evidence,source_unit_id,document_id:'document:'+'6'.repeat(64),start_byte:0,end_byte:10,quotation:'SourceText'}],coverage:{source_examination:'NOT_ESTABLISHED'}};
  const fact_account={...factBody,account_id:contentId('combined-fact-account',factBody)},selection=record_ref=>({record_ref,evidence_span_ids:[evidence]});
  const membershipBody={fact_account_id:fact_account.account_id,event_id,anchor:members[0],members,context:[]},membership_id=contentId('combined-event-membership',membershipBody);
  const claim=(text,references)=>{const body={fact_account_id:fact_account.account_id,membership_id,text,references};return {...body,
    claim_id:contentId('combined-event-claim',body),checks:{structural:'PASS',model:{state:'NOT_CHECKED'},human:'NOT_REVIEWED'},presentation:{state:'DRAFT',reason:null}};};
  const documentClaim=claim('Inphi and Marvell sign NDA',[selection(signing)]),processClaim=claim('Inphi speaks with Qatalyst',[selection(activity)]),
    workClaim=claim('Qatalyst advises Inphi',[selection(advice)]),claims=[documentClaim,processClaim,...(adviceClaim?[workClaim]:[])];
  const event={...membershipBody,membership_id,membership_checks:{structural:'PASS',model:{state:'NOT_CHECKED'},human:'NOT_REVIEWED'},claims,
    presentation:{membership:{state:'DRAFT'},displayable_claim_ids:claims.map(row=>row.claim_id),held_claim_ids:[]}};
  const eventBody={schema:'storylines-combined-event-account/1.0.0',fact_account_id:fact_account.account_id,events:[event],unassigned_fact_refs:[],held_fact_refs:[],source_examination:'NOT_ESTABLISHED'};
  const event_account={...eventBody,event_account_id:contentId('combined-event-account',eventBody)},sourceIndexBody={schema:'storylines-combined-lawyer-reading-source-index/1.0.0',
    fact_account_id:fact_account.account_id,source_units:[{index:0,source_unit_id}],evidence:[{evidence_span_id:evidence,source_unit_id,index:0}]};
  const source_index={...sourceIndexBody,source_index_id:contentId('combined-lawyer-reading-source-index',sourceIndexBody)};
  const layoutEvent={event_id,title_record_id:signing.record_id,title_claim_id:documentClaim.claim_id,kind:proposalAnchor?'PROPOSAL':'NDA',identity_record_ids:[signing.record_id],
    claims:claims.map((row,index)=>({claim_id:row.claim_id,detail_section:proposalAnchor&&index===0?'terms':'discussion',
      card_role:proposalAnchor&&index===0?'PROPOSAL_TERM':'NONE',term_label:proposalAnchor&&index===0?'OTHER_TERM':null})),relationships:[],reading_limitations:[]};
  const layoutBody={schema:'storylines-combined-lawyer-reading-layout/1.0.0',fact_account_id:fact_account.account_id,event_account_id:event_account.event_account_id,
    source_index_id:source_index.source_index_id,events:[layoutEvent],views:{process:[],documents:[],advisers:[]}},layout={...layoutBody,layout_id:contentId('combined-lawyer-reading-layout',layoutBody)};
  const basis={source_account,fact_account,event_account,source_index,layout,...(validSnapshot?{source_origin_snapshot}: {})},inventoryRecord=row=>({record_ref:row.record_ref,value:row.record.value,checks:row.checks,evidence_span_ids:[evidence],owner_event_ids:[event_id]});
  const inventory={schema:'local-inphi-connected-view-selection-inventory/1',status:'PREPARATION_ONLY',applied:false,fact_acceptance:false,
    input:{fact_account_id:fact_account.account_id,event_account_id:'pre-generation-events'},records:[inventoryRecord(facts[0]),inventoryRecord(facts[2]),...(duplicateDocument?[inventoryRecord(facts.at(-1))]:[])],
    adviser_work_candidates:[{record_ref:advice,adviser:'Qatalyst',checks:facts[3].checks,evidence_span_ids:[evidence]}]};
  return {basis,reading:createCombinedLawyerReadingDraft(basis),inventory,canonical_bytes:Buffer.from(canonicalBytes),
    source_units:[{index:0,source_unit_id,document_id:'document:'+'6'.repeat(64),start_byte:0,end_byte:10,text:'SourceText'}],
    ids:{documentClaim:documentClaim.claim_id,processClaim:processClaim.claim_id,workClaim:workClaim.claim_id,activity,aggregateRef}};
}
module.exports={fixture,evidence};
