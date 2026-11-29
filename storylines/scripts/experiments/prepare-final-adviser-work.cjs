'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createReviewedAdviserWork}=require('../../lib/server/combined-adviser-work');
const {loadLocalSourceBundle}=require('../../lib/storylines/local-source-bundle');
const REVISION='5d25b8d9accf133656257968a9f475d0ed4919c12accd10132af637da11261fd';
const PRODUCT='.extract-runs/combined-product-metsera-20260913';
const GROUPS=[
  {adviser:'candidate:89706308a86f43512f235a1b6e493cc12175edf246721665f5db809d34098bf7',name:'Goldman Sachs',
    opinion:'combined-event-claim:f0e0d9945511dd1f035783fc065aa2b2fe5240747d54924c15dec8d01103fa69'},
  {adviser:'candidate:47be4560af5456d2682fcc42ee50935f4ddb35bb147e8b5680dbf3b8d375eea9',name:'Guggenheim Securities',
    opinion:'combined-event-claim:5a1dcb94eed9567bcc615ced84d6947067789198d1312cf9360b0d538be8b0e9'}];
const ANALYSIS='combined-event-claim:cc2a01627943dc81e4fc794ece7b43bd98dafa335581445b8000642282895ca2';
function prepare({directory=process.cwd()}={}){
  const read=file=>JSON.parse(fs.readFileSync(path.join(directory,file)));
  const basis=read(`${PRODUCT}/lawyer-reading-previews/${REVISION}.basis.json`);
  const source_units=read('.extract-runs/extraction-full-background-20260913/inputs.json').source_units;
  const canonical_bytes=loadLocalSourceBundle({directory:path.join(directory,PRODUCT)}).readCanonicalBytes();
  const links=GROUPS.flatMap(group=>[ANALYSIS,group.opinion].map(claim_id=>{
    const identity=basis.fact_account.records.find(row=>row.record_ref.record_id===group.adviser);
    const owner=basis.event_account.events.find(event=>event.claims.some(claim=>claim.claim_id===claim_id));
    const claim=owner.claims.find(claim=>claim.claim_id===claim_id);
    return {adviser_record_ref:identity.record_ref,alias_record_refs:[],owner_event_id:owner.event_id,claim_id,claim,
      references:[...claim.references,{record_ref:identity.record_ref,evidence_span_ids:identity.selected_evidence_span_ids}],
      source_assessment:{state:'SUPPORTED_PROPOSED',method:'AGENT_SOURCE_COMPARISON',
        rationale:`Source 7 expressly identifies ${group.name} as a financial adviser to Metsera after its IPO, separately from its earlier underwriter role. Source 91 expressly attributes the financial analysis review and the separately stated qualified opinion to that same named firm, addressing the Metsera Board. The full cited claim is supported by source 91, including each firm's own opinion qualifications. This attaches existing work to the financial-adviser client identity, not to the IPO capacity. It does not infer attendance, a new engagement date, a joint opinion or new claim wording.`,
        human_review:'NOT_REVIEWED',provider_call:null}};
  }));
  return {basis,source_units,canonical_bytes,review:createReviewedAdviserWork({basis,links,source_units,canonical_bytes})};
}
if(require.main===module){
  if(process.argv.length!==3||process.argv[2]!=='--save')throw Error('Use --save for the prepared review only');
  const {review}=prepare(),directory=path.join(process.cwd(),'.extract-runs/combined-reading-view-reviews-20260914');
  const file=path.join(directory,'adviser-work-final-v1.json');
  fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(file,JSON.stringify(review,null,2)+'\n',{flag:'wx',mode:0o600});
  console.log(JSON.stringify({file,review_id:review.review_id,links:review.links.length,selected:false}));
}
module.exports={prepare,REVISION,GROUPS,ANALYSIS};
