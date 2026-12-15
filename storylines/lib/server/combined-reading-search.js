'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {loadSavedPreparation}=require('../../scripts/experiments/prepare-metsera-combined-search.cjs');
const {searchCombinedAccount,searchCombinedBackgroundPassages}=require('./combined-search');
const {VALUE_KEYS,valueFilterFromFields}=require('./combined-search-values');
const PREPARATION_ID='metsera-combined-search-preparation:31321e7bcb696347b743509c0a52954cfc2bb5ccb162da8dddcc77ccef9c9c14';
const MAX_BYTES=250000;
let cached=null;
function localSearchRequest(req,environment=process.env.NODE_ENV,requireHeader=true) {
  if(environment==='production'||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress)
    ||requireHeader&&req.headers?.['x-storylines-local-search']!=='1')return false;
  try {
    const host=new URL('http://'+req.headers.host);
    return ['localhost','127.0.0.1','[::1]'].includes(host.hostname)
      &&(!req.headers.origin||new URL(req.headers.origin).host===host.host);
  } catch{return false;}
}
function loadLocalCombinedSearch(preparationId=PREPARATION_ID) {
  const secureworks=require('../../server-data/secureworks-search-binding.json');
  const priorBids=require('../../server-data/secureworks-prior-bid-search-binding.json');
  const taleo=require('../../server-data/taleo-reviewed-search-binding.json');
  const taleoAdvice=require('../../server-data/taleo-advice-restored-search-binding.json');
  const taleoQuotation=require('../../server-data/taleo-reported-quotation-search-binding.json');
  const kcs=require('../../server-data/kcs-reviewed-search-binding.json');
  const kcsMay8=require('../../server-data/kcs-complete-may8-search-binding.json');
  const kcsNext=require('../../server-data/kcs-next-seven-search-binding.json');
  const kcsSept2=require('../../server-data/kcs-sept2-discussion-search-binding.json');
  const kcsActivity=require('../../server-data/kcs-sept2-activity-search-binding.json');
  const kcsMay21=require('../../server-data/kcs-may21-search-binding.json');
  const kcsMarch3=require('../../server-data/kcs-march3-search-binding.json');
  const kcsFinalWindow=require('../../server-data/kcs-final-window-search-binding.json');
  const kcsMarch16=require('../../server-data/kcs-march16-search-binding.json');
  const kcsSource33=require('../../server-data/kcs-source33-search-binding.json');
  const kcsThreeDetails=require('../../server-data/kcs-three-details-search-binding.json');
  const kcsFourSource=require('../../server-data/kcs-four-source-search-binding.json');
  const kcsSource10=require('../../server-data/kcs-source10-reviewed-contact-search-binding.json');
  const qts=require('../../server-data/qts-regrouped-search-binding.json');
  const qtsMay14=require('../../server-data/qts-may14-restored-search-binding.json');
  const qtsJune6=require('../../server-data/qts-june6-detail-search-binding.json');
  const inphi=require('../../server-data/inphi-bid-attached-search-binding.json');
  const inphiQualifications=require('../../server-data/inphi-source-qualifications-search-binding.json');
  const inphiOct23=require('../../server-data/inphi-oct23-reports-search-binding.json');
  const inphiOct7=require('../../server-data/inphi-oct7-response-search-binding.json');
  const inphiOct7Contacts=require('../../server-data/inphi-oct7-contacts-search-binding.json');
  const inphiTwoAggregate=require('../../server-data/inphi-two-aggregate-search-binding.json');
  const tiffany=require('../../server-data/tiffany-final-search-binding.json');
  const tiffanyDiscussion=require('../../server-data/tiffany-meeting-discussion-search-binding.json');
  const tiffanyOct28=require('../../server-data/tiffany-oct28-detail-search-binding.json');
  const tiffanyNegotiation=require('../../server-data/tiffany-negotiation-search-binding.json');
  const tiffanyCenterview=require('../../server-data/tiffany-centerview-search-binding.json');
  const tiffanyNov3=require('../../server-data/tiffany-nov3-search-binding.json');
  const tiffanyNov21=require('../../server-data/tiffany-nov21-search-binding.json');
  const tiffanyNegotiationActivity=require('../../server-data/tiffany-negotiation-activity-search-binding.json');
  const tiffanyOct18Activity=require('../../server-data/tiffany-oct18-activity-search-binding.json');
  const tiffanyCommunicatedPosition=require('../../server-data/tiffany-communicated-position-search-binding.json');
if(preparationId!==tiffanyOct18Activity.preparation_id&&preparationId!==kcsSource10.preparation_id&&preparationId!==inphiTwoAggregate.preparation_id&&preparationId!==tiffanyCommunicatedPosition.preparation_id&&preparationId!==kcsFourSource.preparation_id&&preparationId!==kcsThreeDetails.preparation_id&&preparationId!==kcsSource33.preparation_id&&preparationId!==kcsMarch16.preparation_id&&preparationId!==qtsJune6.preparation_id&&preparationId!==kcsFinalWindow.preparation_id&&preparationId!==tiffanyNegotiationActivity.preparation_id&&preparationId!==kcsMarch3.preparation_id&&preparationId!==tiffanyNov21.preparation_id&&preparationId!==tiffanyNov3.preparation_id&&preparationId!==kcsMay21.preparation_id&&preparationId!==inphiOct7Contacts.preparation_id&&preparationId!==tiffanyCenterview.preparation_id&&preparationId!==inphiOct7.preparation_id&&!/^metsera-combined-search-preparation:[a-f0-9]{64}$/.test(preparationId||'')&&preparationId!==tiffanyNegotiation.preparation_id&&preparationId!==secureworks.preparation_id&&preparationId!==priorBids.preparation_id&&preparationId!==taleoAdvice.preparation_id&&preparationId!==taleo.preparation_id&&preparationId!==kcs.preparation_id&&preparationId!==kcsMay8.preparation_id&&preparationId!==kcsNext.preparation_id&&preparationId!==kcsActivity.preparation_id&&preparationId!==kcsSept2.preparation_id&&preparationId!==qtsMay14.preparation_id&&preparationId!==qts.preparation_id&&preparationId!==inphi.preparation_id&&preparationId!==tiffany.preparation_id&&preparationId!==tiffanyDiscussion.preparation_id&&preparationId!==inphiOct23.preparation_id&&preparationId!==inphiQualifications.preparation_id&&preparationId!==tiffanyOct28.preparation_id&&preparationId!==taleoQuotation.preparation_id)throw Error('SEARCH_VERSION_INVALID');
  const extractionDirectory=preparationId===tiffanyOct18Activity.preparation_id
    ?'.extract-runs/tiffany-oct18-activity-search-20261019':preparationId===kcsSource10.preparation_id
    ?'.extract-runs/kcs-source10-reviewed-contact-search-20261019':preparationId===inphiTwoAggregate.preparation_id
    ?'.extract-runs/inphi-two-aggregate-search-20261019':preparationId===tiffanyCommunicatedPosition.preparation_id
    ?'.extract-runs/tiffany-communicated-position-search-20261019':preparationId===kcsFourSource.preparation_id
    ?'.extract-runs/kcs-four-source-search-20261019-v2':preparationId===kcsThreeDetails.preparation_id
    ?'.extract-runs/kcs-three-details-search-20261019':preparationId===kcsSource33.preparation_id
    ?'.extract-runs/kcs-source33-search-20261019':preparationId===kcsMarch16.preparation_id
    ?'.extract-runs/kcs-march16-search-20261019':preparationId===qtsJune6.preparation_id
    ?'.extract-runs/qts-june6-quotation-search-20261019-v2':preparationId===kcsFinalWindow.preparation_id
    ?'.extract-runs/kcs-final-window-search-20261019':preparationId===tiffanyNegotiationActivity.preparation_id
    ?'.extract-runs/tiffany-negotiation-activity-search-20261019':preparationId===kcsMarch3.preparation_id
    ?'.extract-runs/kcs-march3-reference-search-20261019':preparationId===tiffanyNov21.preparation_id
    ?'.extract-runs/tiffany-nov21-search-20261019':preparationId===tiffanyNov3.preparation_id
    ?'.extract-runs/tiffany-nov3-search-20261019':preparationId===kcsMay21.preparation_id
    ?'.extract-runs/kcs-may21-collective-search-20261019':preparationId===inphiOct7Contacts.preparation_id
    ?'.extract-runs/inphi-oct7-contacts-search-20261019':preparationId===tiffanyCenterview.preparation_id
    ?'.extract-runs/tiffany-centerview-search-20261019':preparationId===inphiOct7.preparation_id
    ?'.extract-runs/inphi-oct7-response-search-20261019':preparationId===tiffanyNegotiation.preparation_id
    ?'.extract-runs/tiffany-negotiation-search-20261019':preparationId===inphiOct23.preparation_id
    ?'.extract-runs/inphi-oct23-reports-search-20261019':preparationId===kcsActivity.preparation_id
    ?'.extract-runs/kcs-sept2-activity-search-20261019':preparationId===qtsMay14.preparation_id
    ?'.extract-runs/qts-may14-restored-search-20261019':preparationId===kcsSept2.preparation_id
    ?'.extract-runs/kcs-sept2-discussion-search-20261019':preparationId===taleoQuotation.preparation_id
    ?'.extract-runs/taleo-reported-quotation-search-20261019':preparationId===tiffanyOct28.preparation_id
    ?'.extract-runs/tiffany-oct28-detail-search-20261019':preparationId===kcsNext.preparation_id
    ?'.extract-runs/kcs-next-seven-search-20261019':preparationId===taleoAdvice.preparation_id
    ?'.extract-runs/taleo-advice-restored-search-20261019':preparationId===inphiQualifications.preparation_id
    ?'.extract-runs/inphi-source-qualifications-search-20261019':preparationId===tiffanyDiscussion.preparation_id
    ?'.extract-runs/tiffany-meeting-discussion-search-20261019':preparationId===kcsMay8.preparation_id
    ?'.extract-runs/kcs-complete-may8-search-20261019':preparationId===tiffany.preparation_id
    ?'.extract-runs/tiffany-final-search-20261019':preparationId===inphi.preparation_id
    ?'.extract-runs/inphi-bid-attached-search-20261019':preparationId===qts.preparation_id
    ?'.extract-runs/qts-regrouped-search-20261019':preparationId===kcs.preparation_id
    ?'.extract-runs/kcs-reviewed-search-20261019':preparationId===taleo.preparation_id
    ?'.extract-runs/taleo-reading-61-search-20261019':preparationId===priorBids.preparation_id
    ?'.extract-runs/secureworks-prior-bid-reading-20261018/search':preparationId===secureworks.preparation_id
    ?'.extract-runs/combined-product-secureworks-20261017/combined-search-versions'
    :'.extract-runs/combined-product-metsera-20260913/combined-search-versions';
  const directory=preparationId===priorBids.preparation_id
    ?path.join(require('../root').storylinesRoot(),'server-data/secureworks-hosted/.extract-runs/secureworks-prior-bid-reading-20261018/search')
    :path.join(require('../root').storylinesRoot(),'.extract-runs',extractionDirectory.slice('.extract-runs/'.length));
  const folder=path.join(directory,preparationId.split(':')[1]);
  const key=[folder,...['preparation.json','semantic-review.json','search-index.json'].map(name=>{
    const stat=fs.lstatSync(path.join(folder,name));
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size>10000000)throw Error('SEARCH_FILE_INVALID');
    return [stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join(':');
  })].join('|');
  if(cached?.key!==key)cached={key,value:loadSavedPreparation({directory,preparation_id:preparationId})};
  return cached.value;
}
function metadata(prepared) {
  return {preparationId:prepared.preparation.preparation_id,indexId:prepared.index.index_id,
    concepts:[...new Set(prepared.index.records.map(row=>row.record_ref.concept_id))].sort(),
    recordCount:prepared.index.records.length,passageCount:prepared.index.background_passages?.length||0};
}
function sameReading(index,preview) {
  return !!preview?.draft&&preview.sourceMode==='shared'&&index.fact_account_id===preview.factAccountId
    &&index.source_account_id===preview.sourceAccountId&&index.event_account_id===preview.eventAccountId;
}
async function loadLocalSearchSelection(revision=null,{load=loadLocalCombinedSearch,loadPreview,loadPinned}={}) {
  if(revision!==null&&(typeof revision!=='string'||!/^[a-f0-9]{64}$/.test(revision)))throw Error('SEARCH_QUERY_INVALID');
  let registeredPage=null;
  if(!loadPreview&&revision!==null){
    const runtime=require('./registered-combined-reading-runtime');
    const registration=runtime.registeredReadingForRevision(revision);
    if(registration)registeredPage=await runtime.registeredCombinedReadingRuntime().readPage(runtime.selectionOf(registration));
  }
  const preview=registeredPage?.preview||await (loadPreview||((options)=>require('./lawyer-reading-preview').loadLawyerReadingPreview(options)))({source:'shared',revision});
  if(revision!==null) {
    if(!preview?.draft||preview.revision!==revision)throw Error('SEARCH_READING_UNAVAILABLE');
    const {DEFAULT_SEARCH_BINDINGS,validatePrepared}=require('./registered-combined-reading-search');
    const mapping=DEFAULT_SEARCH_BINDINGS.find(row=>row.reading_revision===revision);
    if(mapping) {
      const runtime=require('./registered-combined-reading-runtime');
      const registration=runtime.registeredReadingForRevision(revision,mapping.registration_id);
      if(!registration)throw Error('SEARCH_READING_UNAVAILABLE');
      const page=registeredPage||await runtime.registeredCombinedReadingRuntime().readPage(runtime.selectionOf(registration));
      const prepared=validatePrepared(await load(mapping.preparation_id),page.binding,mapping);
      if(page.binding.preview_id!==preview.previewId||!sameReading(prepared.index,preview))throw Error('SEARCH_READING_CHANGED');
      return {prepared,preview};
    }
    try {
      const saved=await (loadPinned||((options)=>require('./combined-reading-local-preview').loadCombinedReadingLocalPreview(options)))({directory:require('../root').storylinesRoot(),revision});
      if(saved.preview.previewId!==preview.previewId||saved.preview.revision!==revision||!sameReading(saved.search_index,preview))throw Error('SEARCH_READING_CHANGED');
      return {prepared:{index:saved.search_index,preparation:{preparation_id:saved.preparationId}},preview};
    } catch(error) {if(error.code!=='COMBINED_LOCAL_PREVIEW_DELIVERY_NOT_REGISTERED')throw error;}
  }
  const prepared=await load();
  if(revision!==null&&!sameReading(prepared.index,preview))throw Error('SEARCH_READING_CHANGED');
  return {prepared,preview};
}
function previewLink(index,event,preview) {
  if(!event||!preview?.draft||preview.sourceMode!=='shared'||preview.factAccountId!==index.fact_account_id
    ||preview.sourceAccountId!==index.source_account_id||preview.eventAccountId!==index.event_account_id
    ||!/^[a-f0-9]{64}$/.test(preview.revision||'')
    ||!preview.draft.events.some(row=>row.id===event.event_id))return null;
  return '/storylines/admin/prototype/lawyer-timeline?'+new URLSearchParams({source:'shared',revision:preview.revision,event:event.event_id});
}
function titleFor(record) {
  const value=record?.value||{};
  return [value.meeting_label,value.proposal_label,value.agreement_name,value.subject,value.disclosed_role]
    .find(value=>typeof value==='string'&&value.trim())||(record?.record_ref.concept_id||'Saved event')
      .replace(/[._]/g,' ').replace(/^./,letter=>letter.toUpperCase());
}
function summaryFor(record) {
  const value=record.value;
  const fields=Object.entries(value).filter(([key])=>!key.endsWith('_reference')&&!key.endsWith('_references'))
    .filter(([,value])=>value!==null&&value!==''&&(!Array.isArray(value)||value.length));
  return {record_ref:record.record_ref,fields,held_fields:record.held_fields,
    ...(record.reference_limitations?{reference_limitations:record.reference_limitations,source_semantics:record.source_semantics}:{})};
}
function bounded(value) {
  if(Buffer.byteLength(JSON.stringify(value))>MAX_BYTES)throw Error('SEARCH_RESPONSE_TOO_LARGE');return value;
}
async function runLocalSearch(input,{prepared=loadLocalCombinedSearch(),preview=null}={}) {
  const valueKeys=VALUE_KEYS;
  const keys=['mode','q','concept','party','from','to','cursor','index','id',...valueKeys];
  if(!input||Object.keys(input).some(key=>!keys.includes(key))||Object.values(input).some(value=>typeof value!=='string'))throw Error('SEARCH_QUERY_INVALID');
  const index=prepared.index;
  if(input.index!==index.index_id)throw Error('SEARCH_INDEX_CHANGED');
  const mode=input.mode||'search';
  if(mode!=='search'&&valueKeys.some(key=>input[key]))throw Error('SEARCH_QUERY_INVALID');
  if(mode==='detail') {
    if(!input.id)throw Error('SEARCH_QUERY_INVALID');
    const row=index.records.find(row=>row.owner_event_id===input.id||row.owner_event_id===null&&row.record_ref.record_id===input.id);
    if(!row)throw Error('SEARCH_DETAIL_UNKNOWN');
    const event=row.owner_event_id?index.events.find(event=>event.event_id===row.owner_event_id):null;
    const detail=event?{event_id:event.event_id,membership_id:event.membership_id,anchor:event.anchor,
      members:event.members,context:event.context,presentation:event.presentation}:null;
    return bounded({index_id:index.index_id,kind:event?'OWNER_EVENT':'UNOWNED_RECORD',event:detail,
      record:event?null:row,preview_link:previewLink(index,event,preview)});
  }
  if(mode==='passages') {
    if(['concept','party','from','to','id'].some(key=>input[key]))throw Error('SEARCH_QUERY_INVALID');
    return bounded(searchCombinedBackgroundPassages({index,expected_index_id:index.index_id,
      text:input.q||'',limit:10,cursor:input.cursor||null}));
  }
  if(mode!=='search')throw Error('SEARCH_QUERY_INVALID');
  const query={text:input.q||null,concept_id:input.concept||null,party:input.party||null,
    date_from:input.from||null,date_to:input.to||null,limit:10,cursor:input.cursor||null};
  const value=valueFilterFromFields(input);if(value)query.value=value;
  const result=searchCombinedAccount({index,expected_index_id:index.index_id,query});
  return bounded({index_id:index.index_id,query,coverage:result.coverage,next_cursor:result.next_cursor,
    results:result.results.map(row=>{
      const event=row.owner_event,records=event?.members||row.unowned_records;
      const anchor=event?records.find(record=>record.record_ref.record_id===event.anchor.record_ref.record_id):records[0];
      return {kind:row.kind,id:event?.event_id||records[0].record_ref.record_id,title:titleFor(anchor),
        record_count:event?.members.length||1,context_count:event?.context.length||0,
        matched_records:records.filter(record=>row.matched_record_refs.some(ref=>ref.record_id===record.record_ref.record_id)).map(record=>({...summaryFor(record),
          ...(row.matched_values?{value_matches:row.matched_values.find(item=>item.record_ref.record_id===record.record_ref.record_id)?.items||[]}:{} ),
          ...(row.filter_references?.some(item=>item.record_ref.record_id===record.record_ref.record_id)?{filter_reference:row.filter_references.find(item=>item.record_ref.record_id===record.record_ref.record_id)}:{})})),
        withheld_group_refs:row.withheld_group_refs,preview_link:previewLink(index,event,preview)};
    }),background_passages:result.background_passages,
    limitation:'Literal word matching, not an answer by meaning. Compact matches omit other event fields; expand a result for every saved event field and source quotation.'});
}
function createLocalSearchHandler({load=loadLocalCombinedSearch,loadPreview,loadPinned,environment=()=>process.env.NODE_ENV}={}) {
  return async(req,res)=>{
    res.setHeader('Cache-Control','private, no-store');
    if(!localSearchRequest(req,environment()))return res.status(404).json({error:'Unavailable'});
    if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({error:'Method not allowed'});}
    try {
      const {revision,...query}=req.query;
      const selection=await loadLocalSearchSelection(Object.hasOwn(req.query,'revision')?revision:null,{load,loadPreview,loadPinned});
      const result=await runLocalSearch(query,selection);
      return res.status(200).json({...result,...(revision?{reading_revision:revision}:{})});
    } catch(error) {
      const message=error.message||'';
      if(message==='SEARCH_INDEX_CHANGED')return res.status(409).json({error:'The saved search version changed. Reload this page.'});
      if(message==='SEARCH_DETAIL_UNKNOWN')return res.status(404).json({error:'This saved result is unavailable.'});
      if(message.includes('QUERY_INVALID')||message.includes('CURSOR_INVALID'))return res.status(400).json({error:'Check the search fields and try again.'});
      if(message==='SEARCH_RESPONSE_TOO_LARGE')return res.status(413).json({error:'These results exceed the display limit. Narrow the search. No result text has been cut.'});
      return res.status(503).json({error:'The saved search could not be verified. No substitute data was loaded.'});
    }
  };
}
module.exports={PREPARATION_ID,MAX_BYTES,localSearchRequest,loadLocalCombinedSearch,loadLocalSearchSelection,sameReading,metadata,previewLink,runLocalSearch,createLocalSearchHandler};
