'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {prepareMetseraEventAccount}=require('./prepare-metsera-event-account.cjs');
const {preparePaymentCorrection}=require('./import-metsera-board-payment-correction.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..'),DIR=path.join(ROOT,'.extract-runs/extraction-full-background-20260913');
const PRODUCT=path.join(ROOT,'.extract-runs/combined-product-metsera-20260913');
const REVISION='7bbd3bb8db593de101e4c6376e87db9214604a345b5d30384ee56062ae165d6e';
const sha=value=>createHash('sha256').update(value).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const dependency=file=>({file:path.relative(ROOT,file),sha256:sha(fs.readFileSync(file))});
async function rebind({save=false}={}) {
  const current=await prepareMetseraEventAccount(),repair=preparePaymentCorrection();
  if(current.fact_account.source_binding.analysis_snapshot_id!==repair.snapshot.analysis_snapshot_id)throw Error('DISPLAY_REBIND_CORRECTION_NOT_SELECTED');
  const priorPath=path.join(PRODUCT,'lawyer-reading-previews',REVISION+'.basis.json');
  const prior=read(priorPath),old=prior.fact_account,next=current.fact_account;
  const {account_id,...oldBody}=old;
  if(account_id!==contentId('combined-fact-account',oldBody)
    ||old.source_binding.canonical_sha256!==next.source_binding.canonical_sha256
    ||!isDeepStrictEqual(old.source_binding.background_range,next.source_binding.background_range))throw Error('DISPLAY_REBIND_SOURCE_CHANGED');
  const byId=new Map(next.records.map(row=>[row.record_ref.record_id,row])),changed=[];
  if(old.records.length!==next.records.length)throw Error('DISPLAY_REBIND_RECORD_COUNT_CHANGED');
  for(const before of old.records) {
    const after=byId.get(before.record_ref.record_id);
    if(!after)throw Error('DISPLAY_REBIND_RECORD_MISSING');
    const same=isDeepStrictEqual(before.record_ref,after.record_ref)&&isDeepStrictEqual(before.record.value,after.record.value)
      &&isDeepStrictEqual(before.selected_evidence_span_ids,after.selected_evidence_span_ids);
    if(same)continue;
    const correction=repair.snapshot.automated_source_corrections.find(row=>row.candidate_id===before.record_ref.record_id
      &&row.parent_analysis_snapshot_id===repair.starting_snapshot_id);
    const revision=repair.snapshot.revisions.find(row=>row.revision_id===after.record_ref.selected_revision_id);
    if(!correction||correction.field!=='description'||correction.prior_revision_id!==before.record_ref.selected_revision_id
      ||revision?.prior_revision_id!==before.record_ref.selected_revision_id
      ||!isDeepStrictEqual(after.record.value,{...before.record.value,description:correction.replacement_value}))throw Error('DISPLAY_REBIND_UNREVIEWED_CHANGE');
    changed.push({before:before.record_ref,after:after.record_ref,field:'description',
      correction_id:correction.automated_source_correction_id});
  }
  if(changed.length!==1)throw Error('DISPLAY_REBIND_CHANGE_COUNT_INVALID');
  const local=new Map(current.local_refs.map(row=>[row.key,row.candidate_id]));
  const resolve=ref=>byId.get(local.get(`${ref.window_id}\0${ref.candidate_ref}`));
  const links=read(path.join(DIR,'reading-event-links.json'));
  const affected=links.links.filter(row=>row.claim.refs.some(ref=>resolve(ref)?.record_ref.record_id===changed[0].after.record_id));
  if(affected.length!==1||affected[0].id!=='second-sep21-board-revisits-first'
    ||affected[0].claim.text!=='The later September 21 Board expressly revisited the factors discussed earlier that evening when comparing the Pfizer and Party 1 proposals.'
    ||!current.source_units[89].text.includes('the various factors discussed at the Board earlier that evening as well as prior meetings.'))throw Error('DISPLAY_REBIND_RELATION_REVIEW_CHANGED');
  const receipt={schema:'metsera-reading-support-rebind/1',from_fact_account_id:old.account_id,to_fact_account_id:next.account_id,
    from_source_account_id:old.source_account_id,to_source_account_id:next.source_account_id,
    source_artifacts:[dependency(priorPath),dependency(path.join(PRODUCT,'automated-source-correction-selection-v3.json')),
      dependency(path.join(ROOT,'.extract-runs/combined-board-payment-repair-20260913/source-audit.json'))],
    changed_records:changed,unchanged_selected_records:next.records.length-1,
    affected_relationship_review:{id:affected[0].id,source_index:89,reviewer:'ROOT_AGENT_SOURCE_REVIEW',
      result:'SUPPORTED',reason:'The later meeting expressly revisits the earlier factors. Correcting CVR payment wording does not change that relationship or its order.'},
    existing_reading_review:{source_index:86,result:'SUPPORTED',reason:'Existing structured reading detail already says CVR payments would not be received without approval. It does not repeat the incorrect instrument-receipt wording.'},
    fact_acceptance:false,human_review:false,provider_calls:0};
  const receiptName='reading-support-rebind-v1.json';
  const receiptBytes=JSON.stringify(receipt);
  const receiptDependency={file:path.relative(ROOT,path.join(DIR,receiptName)),sha256:sha(receiptBytes)};
  const chart=read(path.join(DIR,'proposed-proposal-chart-v2.json'));
  for(const row of chart.selections)for(const ref of [row.event,row.calculation]) {
    const selected=resolve(ref);if(!selected||selected.record_ref.record_id===changed[0].after.record_id)throw Error('DISPLAY_REBIND_CHART_RECHECK_REQUIRED');
  }
  chart.source_account_id=next.source_account_id;chart.fact_account_id=next.account_id;chart.event_account_id=current.event_account.event_account_id;
  chart.source_artifacts.push(dependency(path.join(DIR,'proposed-proposal-chart-v2.json')),receiptDependency);
  for(const row of links.reference_bindings)row.record_ref=structuredClone(resolve(row.local_ref).record_ref);
  links.current_account_binding={fact_account_id:next.account_id,source_account_id:next.source_account_id,rebind_receipt:receiptDependency};
  links.source_artifacts.push(dependency(path.join(DIR,'reading-event-links.json')),receiptDependency);
  const groups=read(path.join(DIR,'reading-timeline-groups-v3.json'));
  for(const row of groups.groups)for(const ref of [...row.member_refs,...row.additional_support_refs]) {
    if(resolve(ref)?.record_ref.record_id===changed[0].after.record_id)throw Error('DISPLAY_REBIND_GROUP_RECHECK_REQUIRED');
  }
  groups.fact_account_id=next.account_id;
  groups.source_artifacts.push(dependency(path.join(DIR,'reading-timeline-groups-v3.json')),receiptDependency);
  const files={[receiptName]:receipt,'proposed-proposal-chart-v3.json':chart,'reading-event-links-v2.json':links,'reading-timeline-groups-v4.json':groups};
  if(save)for(const [name,value] of Object.entries(files)) {
    const filename=path.join(DIR,name),encoded=JSON.stringify(value);
    if(fs.existsSync(filename)) {if(fs.readFileSync(filename,'utf8')!==encoded)throw Error('DISPLAY_REBIND_FILE_CONFLICT');}
    else saveExclusive(filename,encoded);
  }
  return {saved:save,from_fact_account_id:old.account_id,to_fact_account_id:next.account_id,changed_records:changed,
    files:Object.fromEntries(Object.entries(files).map(([name,value])=>[name,sha(JSON.stringify(value))]))};
}
if(require.main===module) {
  if(process.argv.length>3||(process.argv[2]&&process.argv[2]!=='--save'))throw Error('DISPLAY_REBIND_ARGUMENT_INVALID');
  rebind({save:process.argv[2]==='--save'}).then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(error.stack);process.exitCode=1;});
}
module.exports={rebind};
