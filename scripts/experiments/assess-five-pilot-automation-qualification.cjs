'use strict';

const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');

const SCHEMA='local-five-pilot-automation-qualification-refusal/1';
const DEALS=Object.freeze(['Inphi','KCS','QTS','Taleo','Tiffany']);
const DEAL_SLUGS=Object.freeze(['inphi-marvell-2020','kansas-city-southern-canadian-pacific-2021',
  'qts-blackstone-2021','taleo-oracle-2012','tiffany-lvmh-2019']);
const POLICY_BODY=Object.freeze({schema:'storylines-automation-policy/1.0.0',version:'1.0.0',
  qualification_state:'UNQUALIFIED',eligible_scopes:Object.freeze([]),evaluation_id:null});
const POLICY=Object.freeze({automation_policy_id:contentId('automation-policy',POLICY_BODY),
  version:POLICY_BODY.version,qualification_state:POLICY_BODY.qualification_state,
  eligible_scopes:POLICY_BODY.eligible_scopes,evaluation_id:POLICY_BODY.evaluation_id});
const ID=/^(analysis-run|analysis-snapshot):[a-f0-9]{64}$/;
const clone=structuredClone;
const fail=code=>{throw Error(`FIVE_PILOT_AUTOMATION_QUALIFICATION_${code}`);};
const names=rows=>[...rows.map(row=>row.name||row.deal)].sort();
const has=(rows,value)=>Array.isArray(rows)&&rows.includes(value);

function assessFivePilotAutomationQualification({checkpoint,preservation_review,continuation}={}){
  if(checkpoint?.schema!=='five-pilot-extraction-checkpoint/1'||checkpoint.read_only!==true
    ||checkpoint.complete_deal_evaluation!==false||!Array.isArray(checkpoint.deals)||checkpoint.deals.length!==5
    ||!isDeepStrictEqual(names(checkpoint.deals),DEALS)
    ||checkpoint.deals.some(row=>!ID.test(row.snapshot_id||'')||typeof row.directory!=='string'||!row.directory)
    ||!has(checkpoint.limitations,'These deals inform changes and are a pilot set, not unseen validation data.')
    ||!has(checkpoint.limitations,'No factual acceptance, qualification, publication or checklist completion is implied.'))fail('CHECKPOINT_INVALID');
  if(preservation_review?.schema!=='five-first-pass-preservation-review/1'||preservation_review.read_only_inputs!==true
    ||preservation_review.provider_calls!==0||preservation_review.publication!==false||preservation_review.fact_acceptance!==false
    ||!Array.isArray(preservation_review.deals)||preservation_review.deals.length!==5
    ||!isDeepStrictEqual(names(preservation_review.deals),DEALS)
    ||typeof preservation_review.scope!=='string'||!preservation_review.scope.includes('Not untouched evaluation status')
    ||preservation_review.deals.some(row=>!ID.test(row.run_id||'')||!ID.test(row.snapshot_id||'')
      ||!['partial','ready'].includes(row.status)))fail('PRESERVATION_REVIEW_INVALID');
  if(continuation?.schema!=='existing-evidence-continuation-preparation/1'||continuation.qualification!==false
    ||continuation.not_authorisation!==true||continuation.provider_calls!==0||continuation.remote_writes!==0
    ||!Array.isArray(continuation.pilot_deals)||continuation.pilot_deals.length!==5
    ||!isDeepStrictEqual([...continuation.pilot_deals].sort(),DEAL_SLUGS)
    ||!has(continuation.prohibited_inference,'Development source-review PASS is not untouched qualification.')
    ||!has(continuation.prohibited_inference,'No fifty-deal expansion, production cutover or held database activation follows.'))fail('CONTINUATION_INVALID');
  const checkpointByName=new Map(checkpoint.deals.map(row=>[row.name,row]));
  const preservationByName=new Map(preservation_review.deals.map(row=>[row.deal,row]));
  const development_evidence=DEALS.map(name=>{
    const measured=checkpointByName.get(name),preserved=preservationByName.get(name);
    return {deal:name,evidence_class:'DEVELOPMENT',development_use:'INFORMED_CHANGES',
      untouched_for_qualification:false,checkpoint_snapshot_id:measured.snapshot_id,
      preserved_run_id:preserved.run_id,preserved_snapshot_id:preserved.snapshot_id,
      preserved_run_status:preserved.status};
  });
  const body={schema:SCHEMA,decision:'REFUSE_QUALIFICATION',qualification_eligibility:'INELIGIBLE_NO_UNTOUCHED_EVALUATION_SET',
    reason_codes:['ALL_FIVE_PILOTS_INFORMED_DEVELOPMENT','COMPLETE_DEAL_EVALUATION_ABSENT',
      'NO_ELIGIBLE_VALIDATION_SET','NO_NEW_DEAL_AUTHORITY','POLICY_REMAINS_UNQUALIFIED'],
    policy:clone(POLICY),evidence:{development:development_evidence,qualification:[],untouched_evaluation:[]},
    counts:{pilot_deals:5,development_deals:5,qualification_deals:0,untouched_evaluation_deals:0},
    future_qualification:{requires_new_untouched_deals:true,new_deals_authorised:false,state:'NOT_AUTHORISED'},
    policy_changed:false,provider_calls:0,remote_writes:0,production_changes:0,fact_acceptance:false,publication:false};
  return Object.freeze({...body,assessment_id:contentId('five-pilot-automation-qualification-refusal',body)});
}

module.exports={SCHEMA,POLICY,assessFivePilotAutomationQualification};
