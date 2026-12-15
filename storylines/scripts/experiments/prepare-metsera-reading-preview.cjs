'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {createCombinedEventAccount}=require('../../lib/server/combined-event-account');
const {createCombinedLawyerReadingDraft}=require('../../lib/server/combined-lawyer-reading-draft');
const {inspectLawyerReadingDraft}=require('../../lib/storylines/lawyer-reading-draft');
const {applyReadingSummaryRevisions}=require('../../lib/server/combined-reading-summary-revisions');
const {prepareMetseraEventAccount}=require('./prepare-metsera-event-account.cjs');
const {saveSharedReadingPreview,selectSharedReadingPreview}=require('../../lib/server/save-shared-reading-preview');
const ROOT=path.resolve(__dirname,'../..');
const DIR=path.join(ROOT,'.extract-runs/extraction-full-background-20260913');
const PRODUCT=path.join(ROOT,'.extract-runs/combined-product-metsera-20260913');
const SECTIONS=['discussion','advice','decisions','terms','follow_up'];
const key=ref=>`${ref.window_id}\0${ref.candidate_ref}`;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function checkedFile(file,sha) {
  const filename=file.startsWith('.extract-runs/')?path.resolve(ROOT,file):path.resolve(DIR,file);
  if(!filename.startsWith(ROOT+path.sep)||hash(fs.readFileSync(filename))!==sha)throw Error('READING_ARTIFACT_CHANGED: '+file);
}
function readClaims(filename) {
  const bytes=fs.readFileSync(path.join(DIR,filename)),data=JSON.parse(bytes);
  if(data.fact_acceptance!==false)throw Error('READING_UNEXPECTED_ACCEPTANCE');
  if(data.schema==='proposed-lawyer-reading-claims/1') {
    checkedFile(data.membership_artifact.file,data.membership_artifact.sha256);
    for(const row of [...data.source_artifacts,...(data.repair_dependencies||[])]) {
      if(row.file==='inputs.json'&&data.root_source_binding) {
        const binding=data.root_source_binding;
        checkedFile(binding.file,binding.sha256);checkedFile(binding.observed_file,binding.observed_file_sha256);
        const actual=JSON.parse(fs.readFileSync(path.join(DIR,binding.file))).source_units;
        const observed=JSON.parse(fs.readFileSync(path.join(DIR,binding.observed_file))).readOnlyObserved;
        if(observed.observed_file_sha256!==row.sha256||!isDeepStrictEqual(
          actual.map(({index,text})=>({index,text})),observed.source_units.map(({index,text})=>({index,text})))) {
          throw Error('READING_OBSERVED_SOURCE_TEXT_MISMATCH');
        }
      } else checkedFile(row.file,row.sha256);
    }
    return {entries:data.entries,native_entries:data.entries,dependencies:data.repair_dependencies||[],sha256:hash(bytes),filename};
  }
  if(data.schema==='agent-proposed-reading-claims/1') {
    checkedFile(data.membership_path,data.membership_sha256);checkedFile(data.source_path,data.source_sha256);
    for(const row of data.window_bindings)checkedFile(row.result_path,row.result_sha256);
    return {entries:data.groups.map(row=>({...row,title_claim:row.title,summary_claims:row.summary,
      detailed_claims:row.detail,timeline_visibility:row.timeline_visibility||'TIMELINE'})),
      native_entries:data.groups,dependencies:[],sha256:hash(bytes),filename};
  }
  throw Error('READING_CLAIMS_SCHEMA_INVALID');
}
function labelRole(label) {
  return {Consideration:'CONSIDERATION',Status:'STATUS',Conditions:'CONDITION',Condition:'CONDITION',
    Exclusivity:'EXCLUSIVITY',Changes:'CHANGES'}[label]||'OTHER_TERM';
}
function readingKind(kind,concept) {
  if(concept==='bid.proposal')return 'PROPOSAL';
  return kind==='BOARD'?'BOARD':kind==='NDA'?'NDA':
    ['PROPOSAL','TARGET_COUNTERPROPOSAL'].includes(kind)?'PROPOSAL':'EVENT';
}
function readViewLinks() {
  const filename='reading-view-links.json',bytes=fs.readFileSync(path.join(DIR,filename)),data=JSON.parse(bytes);
  if(data.schema!=='proposed-lawyer-reading-view-links/1'||data.fact_acceptance!==false||data.human_review!==false
    ||!Array.isArray(data.relationship_claims)||!data.views)throw Error('READING_VIEW_LINKS_INVALID');
  for(const row of [...data.source_artifacts,...data.membership_artifacts,...data.source_claim_artifacts])checkedFile(row.file,row.sha256);
  return {data,filename,sha256:hash(bytes)};
}
function readProposalChart(prepared,resolve) {
  const filename=fs.existsSync(path.join(DIR,'proposed-proposal-chart-v3.json'))?'proposed-proposal-chart-v3.json':'proposed-proposal-chart-v2.json';
  const bytes=fs.readFileSync(path.join(DIR,filename)),data=JSON.parse(bytes);
  if(data.schema!=='proposed-proposal-chart/2'||data.selection_version!==2||data.fact_acceptance!==false
    ||!Array.isArray(data.source_artifacts)||!Array.isArray(data.selections))throw Error('READING_CHART_INVALID');
  for(const row of data.source_artifacts)checkedFile(row.file,row.sha256);
  if(data.source_account_id!==prepared.fact_account.source_account_id
    ||data.fact_account_id!==prepared.fact_account.account_id
    ||data.event_account_id!==prepared.event_account.event_account_id)throw Error('READING_CHART_ACCOUNT_BINDING_INVALID');
  const selections=data.selections.map(row=>{
    const proposal=resolve(row.event).record_ref,calculation=resolve(row.calculation).record_ref;
    const selected={event_id:proposal.occurrence_id,proposal_record_id:proposal.record_id,
      calculation_record_id:calculation.record_id,metric:row.metric,amount_source:row.amount_source,qualifier:row.qualifier};
    for(const field of ['event_id','proposal_record_id','calculation_record_id','metric','qualifier']) {
      if(selected[field]!==row.expected?.[field])throw Error('READING_CHART_EXPECTED_ID_MISMATCH: '+field);
    }
    return selected;
  });
  return {data,selections,filename,sha256:hash(bytes)};
}
function readEventLinks(prepared,resolve) {
  const filename=fs.existsSync(path.join(DIR,'reading-event-links-v2.json'))?'reading-event-links-v2.json':'reading-event-links.json';
  const bytes=fs.readFileSync(path.join(DIR,filename)),data=JSON.parse(bytes);
  if(data.schema!=='proposed-lawyer-reading-event-links/1'||data.status!=='PROPOSED'
    ||data.fact_acceptance!==false||data.human_review!==false||!Array.isArray(data.links)
    ||!Array.isArray(data.reference_bindings))throw Error('READING_EVENT_LINKS_INVALID');
  for(const row of data.source_artifacts)checkedFile(row.file,row.sha256);
  const base=data.base_preview;
  checkedFile(base.file,base.sha256);checkedFile(base.basis_file,base.basis_sha256);
  if(data.current_account_binding) {
    const binding=data.current_account_binding;
    checkedFile(binding.rebind_receipt.file,binding.rebind_receipt.sha256);
    const receipt=JSON.parse(fs.readFileSync(path.resolve(ROOT,binding.rebind_receipt.file)));
    for(const row of receipt.source_artifacts)checkedFile(row.file,row.sha256);
    if(receipt.schema!=='metsera-reading-support-rebind/1'||receipt.fact_acceptance!==false||receipt.human_review!==false
      ||receipt.from_fact_account_id!==base.fact_account_id||receipt.from_source_account_id!==base.source_account_id
      ||receipt.to_fact_account_id!==prepared.fact_account.account_id
      ||receipt.to_source_account_id!==prepared.fact_account.source_account_id
      ||binding.fact_account_id!==receipt.to_fact_account_id||binding.source_account_id!==receipt.to_source_account_id) {
      throw Error('READING_EVENT_LINK_REBIND_INVALID');
    }
  } else if(base.fact_account_id!==prepared.fact_account.account_id
    ||base.source_account_id!==prepared.fact_account.source_account_id)throw Error('READING_EVENT_LINK_ACCOUNT_MISMATCH');
  const refs=new Map();
  for(const row of data.reference_bindings) {
    if(refs.has(key(row.local_ref))||!isDeepStrictEqual(resolve(row.local_ref).record_ref,row.record_ref)) {
      throw Error('READING_EVENT_LINK_REFERENCE_CHANGED');
    }
    refs.set(key(row.local_ref),row);
  }
  const ids=new Set();
  for(const row of data.links) {
    if(!row.id||ids.has(row.id)||typeof row.orders_events!=='boolean'
      ||!['FOLLOWS','CHANGES','RESPONDS_TO','SAME_SUBJECT'].includes(row.relation)
      ||key(row.from)===key(row.to)||!Array.isArray(row.claim?.refs)||!row.claim.refs.length
      ||!Array.isArray(row.source_evidence)||!row.source_evidence.length)throw Error('READING_EVENT_LINK_INVALID');
    ids.add(row.id);
    for(const ref of [row.from,row.to,...row.claim.refs])if(!refs.has(key(ref)))throw Error('READING_EVENT_LINK_REFERENCE_MISSING');
    if(![row.from,row.to].every(ref=>row.claim.refs.some(claimRef=>key(claimRef)===key(ref)))) {
      throw Error('READING_EVENT_LINK_ANCHOR_SUPPORT_MISSING');
    }
    for(const evidence of row.source_evidence) {
      const source=prepared.source_units.find(unit=>unit.index===evidence.source_index);
      if(!source||typeof evidence.quote!=='string'||!evidence.quote.trim()||!source.text.includes(evidence.quote)
        ||!row.claim.source_indices.includes(evidence.source_index))throw Error('READING_EVENT_LINK_QUOTE_MISMATCH');
    }
  }
  return {data,filename,sha256:hash(bytes)};
}
async function prepareMetseraReadingPreview({files=['reading-claims-0-29.json','reading-claims-30-64.json','reading-claims-65-94.json'],
  allow_partial=false,selection_file='automated-source-correction-selection-v3.json'}={}) {
  const prepared=await prepareMetseraEventAccount({selection_file});
  if(prepared.failures.length)throw Error('READING_GROUPING_FAILED: '+JSON.stringify(prepared.failures));
  const facts=prepared.fact_account,local=new Map(prepared.local_refs.map(row=>[row.key,row.candidate_id]));
  const records=new Map(facts.records.map(row=>[row.record_ref.record_id,row]));
  const evidence=new Map(facts.evidence_catalog.map(row=>[row.evidence_span_id,row]));
  const unitIndex=new Map(prepared.source_units.map(row=>[row.source_unit_id,row.index]));
  const resolve=ref=>{const row=records.get(local.get(key(ref)));if(!row)throw Error('READING_LOCAL_REF_INVALID: '+key(ref));return row;};
  const chartFile=allow_partial?null:readProposalChart(prepared,resolve);
  const claimFiles=files.map(readClaims);
  const viewFile=allow_partial?null:readViewLinks();
  const eventLinkFile=allow_partial?null:readEventLinks(prepared,resolve);
  if(viewFile&&viewFile.data.source_claim_artifacts.some(row=>!claimFiles.some(file=>file.filename===row.file&&file.sha256===row.sha256))) {
    throw Error('READING_VIEW_CLAIM_BINDING_INVALID');
  }
  for(const file of claimFiles)for(const dependency of file.dependencies) {
    if(!isDeepStrictEqual(resolve(dependency.target).record.value[dependency.target.field],dependency.expected_repaired_value)) {
      throw Error('READING_REPAIR_NOT_SELECTED: '+dependency.id);
    }
  }
  const summaryFilename='reading-summary-revisions-v2.json';
  const summaryBytes=allow_partial?null:fs.readFileSync(path.join(DIR,summaryFilename));
  const summaryArtifact=summaryBytes?JSON.parse(summaryBytes):null;
  for(const row of summaryArtifact?.source_artifacts||[])checkedFile(row.file,row.sha256);
  const titleFilename='reading-title-revisions-v1.json';
  const titleBytes=allow_partial?null:fs.readFileSync(path.join(DIR,titleFilename)),titleArtifact=titleBytes?JSON.parse(titleBytes):null;
  for(const row of titleArtifact?.source_artifacts||[])checkedFile(row.file,row.sha256);
  const baseEntries=claimFiles.flatMap(file=>file.entries);
  const summaryEntries=summaryArtifact?applyReadingSummaryRevisions(baseEntries,summaryArtifact):baseEntries;
  const entries=titleArtifact?applyReadingSummaryRevisions(summaryEntries,titleArtifact):summaryEntries;
  const seen=new Set(),eventByAnchor=new Map(
    prepared.event_draft.events.map(row=>[row.anchor.record_ref.record_id,row]));
  const layouts=[],builders=new Map();
  function bindClaim(raw) {
    if(typeof raw?.text!=='string'||!raw.text.trim()||!Array.isArray(raw.refs)||!raw.refs.length
      ||!Array.isArray(raw.source_indices)||!raw.source_indices.length)throw Error('READING_CLAIM_INVALID');
    const text=raw.topic?`${raw.topic}: ${raw.text}`:raw.text;
    const references=raw.refs.map(ref=>{
      const record=resolve(ref);
      const evidence_span_ids=record.selected_evidence_span_ids.filter(id=>raw.source_indices.includes(unitIndex.get(evidence.get(id)?.source_unit_id))).sort();
      if(!evidence_span_ids.length)throw Error('READING_CLAIM_CITATION_MISSING: '+key(ref)+' '+text);
      return {record_ref:record.record_ref,evidence_span_ids};
    });
    return {text,references};
  }
  for(const entry of entries) {
    const anchor=resolve(entry.anchor),event=eventByAnchor.get(anchor.record_ref.record_id);
    if(!event||seen.has(anchor.record_ref.record_id))throw Error('READING_ENTRY_MEMBERSHIP_INVALID: '+key(entry.anchor));
    seen.add(anchor.record_ref.record_id);
    const owned=[event.anchor,...event.members].map(row=>records.get(row.record_ref.record_id));
    const kind=readingKind(entry.kind,anchor.record_ref.concept_id);
    const placements=[],claimKeys=new Map();
    const add=(raw,section,role='NONE',term_label=null,display=true)=>{
      const claim=bindClaim(raw),id=contentId('proposed-reading-bound-claim',claim);
      let index=claimKeys.get(id);
      if(index===undefined){index=event.claims.length;event.claims.push(claim);claimKeys.set(id,index);}
      if(display) {
        const placement=placements.find(row=>row.index===index);
        if(!placement)placements.push({index,detail_section:section,card_role:role,term_label});
        else if(role!=='NONE')Object.assign(placement,{detail_section:section,card_role:role,term_label});
      }
      return index;
    };
    builders.set(key(entry.anchor),{event,add,event_id:anchor.record_ref.occurrence_id});
    const titleIndex=add(entry.title_claim,kind==='BOARD'?'discussion':'terms');
    for(const section of SECTIONS)for(const claim of entry.detailed_claims[section]||[])add(claim,section);
    const summary=kind==='PROPOSAL'&&entry.proposal_rows?entry.proposal_rows.map(row=>({...row.claim,label:row.label})):entry.summary_claims;
    for(const claim of summary) {
      if(kind==='BOARD') {
        const section=claim.detail_section||SECTIONS.find(section=>(entry.detailed_claims[section]||[])
          .some(detail=>detail.text===claim.text))||'discussion';
        add(claim,section,'BOARD_POINT');
      }
      else if(kind==='PROPOSAL')add(claim,'terms','PROPOSAL_TERM',labelRole(claim.label));
      else if(kind==='NDA')add(claim,'terms',/standstill/i.test(claim.text)?'NDA_STANDSTILL':'NONE');
      else add(claim,'discussion','EVENT_POINT');
    }
    const identities=kind==='BOARD'?owned.filter(row=>row.record_ref.concept_id==='meeting.attendance'):
      kind==='NDA'?[anchor]:kind==='PROPOSAL'?[anchor]:[];
    layouts.push({event_id:anchor.record_ref.occurrence_id,kind,title_record_id:anchor.record_ref.record_id,
      titleIndex,identity_record_ids:identities.map(row=>row.record_ref.record_id),placements,relationships:[],
      timeline_visibility:entry.timeline_visibility||'TIMELINE'});
  }
  if(!allow_partial&&seen.size!==prepared.event_draft.events.length)throw Error('READING_EVENT_COVERAGE_INCOMPLETE');
  const boundViewClaims=new Map(),proofs=new Map(),nativeEntries=new Map();
  for(const file of claimFiles)for(const entry of file.native_entries)nativeEntries.set(`${file.filename}\0${key(entry.anchor)}`,entry);
  const ensureContext=(event,raw)=>{
    const bound=bindClaim(raw),owned=new Set([event.anchor,...event.members].map(row=>row.record_ref.record_id));
    for(const reference of bound.references) {
      if(owned.has(reference.record_ref.record_id))continue;
      const existing=event.context.find(row=>row.record_ref.record_id===reference.record_ref.record_id);
      if(existing)existing.evidence_span_ids=[...new Set([...existing.evidence_span_ids,...reference.evidence_span_ids])].sort();
      else event.context.push(reference);
    }
  };
  const viewClaim=(reference,display=false)=>{
    const referenceKey=JSON.stringify(reference);
    let raw,builder;
    if(reference.relationship_id) {
      raw=proofs.get(reference.relationship_id);
      if(!raw)throw Error('READING_VIEW_PROOF_NOT_FOUND: '+reference.relationship_id);
      builder=builders.get(key(raw.event_anchor));
    } else {
      raw=nativeEntries.get(`${reference.artifact}\0${key(reference.event_anchor)}`);
      if(!Array.isArray(reference.path)||!reference.path.length
        ||!['title','title_claim','summary','summary_claims','detail','detailed_claims','proposal_rows'].includes(reference.path[0])) {
        throw Error('READING_VIEW_CLAIM_PATH_INVALID');
      }
      for(const segment of reference.path) {
        if(!raw||!Object.hasOwn(raw,segment)||['__proto__','prototype','constructor'].includes(segment))throw Error('READING_VIEW_CLAIM_PATH_INVALID');
        raw=raw[segment];
      }
      builder=builders.get(key(reference.event_anchor));
    }
    if(!builder)throw Error('READING_VIEW_EVENT_NOT_FOUND');
    ensureContext(builder.event,raw);
    const section=reference.path?.find(segment=>SECTIONS.includes(segment))||'discussion';
    const result={event_id:builder.event_id,index:builder.add(raw,section,'NONE',null,display)};
    boundViewClaims.set(referenceKey,result);
    return result;
  };
  if(viewFile) {
    for(const proof of viewFile.data.relationship_claims) {
      if(typeof proof.id!=='string'||proofs.has(proof.id)||proof.status!=='PROPOSED')throw Error('READING_VIEW_PROOF_INVALID');
      proofs.set(proof.id,proof);
    }
    for(const proof of proofs.values())viewClaim({relationship_id:proof.id});
    for(const row of [...viewFile.data.views.documents,...viewFile.data.views.advisers]) {
      for(const claim of row.claim_refs)viewClaim(claim,true);
      if(row.title_claim_ref)viewClaim(row.title_claim_ref,true);
      for(const claim of row.relationship_claim_refs||[])viewClaim(claim,true);
    }
  }
  const boundEventLinks=[];
  for(const link of eventLinkFile?.data.links||[]) {
    const from=builders.get(key(link.from)),to=builders.get(key(link.to));
    if(!from||!to)throw Error('READING_EVENT_LINK_TARGET_NOT_BOUND');
    ensureContext(from.event,link.claim);
    const index=from.add(link.claim,'follow_up');
    boundEventLinks.push({from:from.event_id,to:to.event_id,index,relation:link.relation,orders_events:link.orders_events});
  }
  const timelineGroupFilename=fs.existsSync(path.join(DIR,'reading-timeline-groups-v4.json'))?'reading-timeline-groups-v4.json':'reading-timeline-groups-v3.json';
  const timelineGroupBytes=allow_partial?null:fs.readFileSync(path.join(DIR,timelineGroupFilename));
  const timelineGroupArtifact=timelineGroupBytes?JSON.parse(timelineGroupBytes):null;
  const boundTimelineGroups=[];
  if(timelineGroupArtifact) {
    if(timelineGroupArtifact.schema!=='proposed-lawyer-reading-timeline-groups/1'
      ||timelineGroupArtifact.fact_acceptance!==false||timelineGroupArtifact.human_review!==false
      ||timelineGroupArtifact.fact_account_id!==facts.account_id||!Array.isArray(timelineGroupArtifact.groups)) {
      throw Error('READING_TIMELINE_GROUP_ARTIFACT_INVALID');
    }
    for(const row of timelineGroupArtifact.source_artifacts)checkedFile(row.file,row.sha256);
    for(const group of timelineGroupArtifact.groups) {
      if(!Array.isArray(group.member_refs)||!group.member_refs.length||!Array.isArray(group.additional_support_refs)
        ||typeof group.source_quote!=='string'||!group.source_quote.trim()
        ||!prepared.source_units.some(unit=>group.source_indices.includes(unit.index)&&unit.text.includes(group.source_quote))) {
        throw Error('READING_TIMELINE_GROUP_SOURCE_INVALID');
      }
      const builder=builders.get(key(group.member_refs[0]));
      const event_ids=group.member_refs.map(ref=>{
        const member=builders.get(key(ref));if(!member)throw Error('READING_TIMELINE_GROUP_MEMBER_MISSING');return member.event_id;
      });
      const bind=text=>{
        const raw={text,refs:[...group.member_refs,...group.additional_support_refs],source_indices:group.source_indices};
        ensureContext(builder.event,raw);return builder.add(raw,'discussion','NONE',null,false);
      };
      boundTimelineGroups.push({group_id:contentId('combined-timeline-group',{fact_account_id:facts.account_id,event_ids}),
        event_ids,owner:builder.event_id,title:bind(group.title),summary:bind(group.summary),date:bind(group.date_label)});
    }
  }
  const event_account=createCombinedEventAccount({...prepared,event_draft:prepared.event_draft});
  const eventLookup=new Map(event_account.events.map(row=>[row.event_id,row]));
  for(const link of boundEventLinks)layouts.find(row=>row.event_id===link.from).relationships.push({
    event_id:link.to,relationship:link.relation,claim_id:eventLookup.get(link.from).claims[link.index].claim_id,
    orders_events:link.orders_events});
  const claimId=reference=>{
    const bound=boundViewClaims.get(JSON.stringify(reference));
    const id=bound&&eventLookup.get(bound.event_id)?.claims[bound.index]?.claim_id;
    if(!id)throw Error('READING_VIEW_CLAIM_NOT_BOUND');
    return id;
  };
  const eventId=reference=>{
    const id=builders.get(key(reference))?.event_id;
    if(!id)throw Error('READING_VIEW_EVENT_NOT_BOUND');
    return id;
  };
  const unique=values=>[...new Set(values)];
  const identityLinks=(rows,itemKey,referenceKey,resolveItem)=>{
    const links=new Map();
    for(const row of rows||[]) {
      const id=resolveItem(row[referenceKey]),proof=claimId(row.relationship_claim_ref);
      if(links.has(id)&&links.get(id)!==proof)throw Error('READING_VIEW_LINK_CONFLICT');
      links.set(id,proof);
    }
    return [...links].map(([id,relationship_claim_id])=>({[itemKey]:id,relationship_claim_id}));
  };
  const views=viewFile?{
    process:viewFile.data.views.process.map(row=>({party_record_id:resolve(row.party_ref).record_ref.record_id,
      party_label:row.party_label,event_ids:unique(row.event_anchors.map(eventId)),
      identity_links:identityLinks(row.identity_links,'event_id','event_anchor',eventId)})),
    documents:viewFile.data.views.documents.map(row=>({title_record_id:resolve(row.title_ref).record_ref.record_id,
      title_claim_id:claimId(row.title_claim_ref),claim_ids:unique(row.claim_refs.map(claimId)),
      identity_links:identityLinks(row.identity_links,'claim_id','claim_ref',claimId)})),
    advisers:viewFile.data.views.advisers.map(row=>({adviser_record_id:resolve(row.adviser_ref).record_ref.record_id,
      claim_ids:unique(row.claim_refs.map(claimId)),relationship_claim_ids:unique(row.relationship_claim_refs.map(claimId)),
      attendance_record_ids:unique(row.attendance_refs.map(reference=>resolve(reference).record_ref.record_id)),
      identity_links:identityLinks(row.identity_links,'claim_id','claim_ref',claimId),
      attendance_links:identityLinks(row.attendance_links,'attendance_record_id','attendance_ref',reference=>resolve(reference).record_ref.record_id)}))
  }:{process:[],documents:[],advisers:[]};
  if(chartFile)views.proposal_chart=chartFile.selections;
  if(timelineGroupArtifact)views.timeline_groups=boundTimelineGroups.map(group=>({group_id:group.group_id,event_ids:group.event_ids,
    title_claim_id:eventLookup.get(group.owner).claims[group.title].claim_id,
    summary_claim_id:eventLookup.get(group.owner).claims[group.summary].claim_id,
    date_claim_id:eventLookup.get(group.owner).claims[group.date].claim_id}));
  const sourceBody={schema:'storylines-combined-lawyer-reading-source-index/1.0.0',fact_account_id:facts.account_id,
    source_units:prepared.source_units.map(({index,source_unit_id})=>({index,source_unit_id})),
    evidence:facts.evidence_catalog.map(row=>({evidence_span_id:row.evidence_span_id,
      source_unit_id:row.source_unit_id,index:unitIndex.get(row.source_unit_id)}))};
  const source_index={...sourceBody,source_index_id:contentId('combined-lawyer-reading-source-index',sourceBody)};
  const layoutBody={schema:'storylines-combined-lawyer-reading-layout/1.0.0',order:'CHRONOLOGICAL',fact_account_id:facts.account_id,
    ...(chartFile?{proposal_chart_selection_version:chartFile.data.selection_version}:{}),
    event_account_id:event_account.event_account_id,source_index_id:source_index.source_index_id,
    events:layouts.map(({titleIndex,placements,...row})=>({...row,
      title_claim_id:eventLookup.get(row.event_id).claims[titleIndex].claim_id,
      claims:placements.map(({index,...placement})=>({...placement,claim_id:eventLookup.get(row.event_id).claims[index].claim_id}))})),
    views};
  const layout={...layoutBody,layout_id:contentId('combined-lawyer-reading-layout',layoutBody)};
  const output=createCombinedLawyerReadingDraft({source_account:prepared.source_account,fact_account:facts,event_account,source_index,layout});
  if(chartFile&&!isDeepStrictEqual(output.viewSelections.proposal_chart,chartFile.data.selections.map(row=>row.expected))) {
    throw Error('READING_CHART_EXPECTED_VALUE_MISMATCH');
  }
  const body={schema:'storylines-combined-lawyer-reading-preview/1.0.0',...output,
    sourceUnits:prepared.source_units.map(({index,text})=>({index,text}))};
  const preview={...body,preview_id:contentId('combined-lawyer-reading-preview',body)};
  const issues=inspectLawyerReadingDraft(output.draft,prepared.source_units.length,{detailWordLimit:15000});
  return {preview,issues,fact_account:facts,source_account:prepared.source_account,event_account,source_index,layout,
    source_claim_artifacts:claimFiles.map(({filename,sha256})=>({filename,sha256})),
    source_view_artifact:viewFile?{filename:viewFile.filename,sha256:viewFile.sha256}:null,
    source_chart_artifact:chartFile?{filename:chartFile.filename,sha256:chartFile.sha256}:null,
    source_event_link_artifact:eventLinkFile?{filename:eventLinkFile.filename,sha256:eventLinkFile.sha256}:null,
    source_summary_revision_artifact:summaryBytes?{filename:summaryFilename,sha256:hash(summaryBytes)}:null,
    source_title_revision_artifact:titleBytes?{filename:titleFilename,sha256:hash(titleBytes)}:null,
    source_timeline_group_artifact:timelineGroupBytes?{filename:timelineGroupFilename,sha256:hash(timelineGroupBytes)}:null,
    held_view_selections:viewFile?.data.held_selections||[]};
}
if(require.main===module)prepareMetseraReadingPreview().then(result=>{
  if(process.argv[2]==='--save') {
    if(result.issues.length)throw Error('READING_PREVIEW_INVALID: '+JSON.stringify(result.issues));
    saveSharedReadingPreview({directory:ROOT,preview:result.preview,basis:{...result,preview:undefined}});
    if(process.argv.includes('--select')) {
      const filename=path.join(PRODUCT,'lawyer-reading-previews/latest.json');
      const previous=fs.existsSync(filename)?JSON.parse(fs.readFileSync(filename,'utf8')):null;
      selectSharedReadingPreview({directory:ROOT,revision:result.preview.revision,expected_selection_id:previous?.selection_id||null});
    }
  }
  console.log(JSON.stringify({revision:result.preview.revision,events:result.preview.draft.events.length,
    views:Object.fromEntries(Object.entries(result.layout.views).map(([name,rows])=>[name,rows.length])),issues:result.issues}));
}).catch(error=>{console.error(error.stack);process.exitCode=1;});
module.exports={readClaims,readingKind,prepareMetseraReadingPreview};
