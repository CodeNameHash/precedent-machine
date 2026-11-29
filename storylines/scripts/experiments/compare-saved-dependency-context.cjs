const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {createFilePhase1AStore}=require('../../lib/storylines/phase1a-store');
const {reconstructSectionContext}=require('../../lib/storylines/phase1a-section-context');
const {modelRequestDigest}=require('../../lib/storylines/phase1a-model-provider');
const base=path.resolve(__dirname,'../../.extract-runs/qts-normal-profile210-prompt14-proof-processing-20261019-v1');
const run=createFilePhase1AStore({directory:path.resolve(base,'work/analysis'),readOnly:true}).listRuns()[0];
const selector=process.argv[2]||'ordered-section-context/3.0.0';
assert(['ordered-section-context/3.0.0','ordered-section-context/3.1.0'].includes(selector));
for(const seq of [34,41]){
const dir=path.join(base,'batches',seq===34?'9':'11');
const file=fs.readdirSync(dir).find(f=>f.endsWith('.request.json')&&JSON.parse(fs.readFileSync(path.join(dir,f))).sequence_index===seq);
const original=JSON.parse(fs.readFileSync(path.join(dir,file)));
const manifest={...run.section_manifest,...(original.section_context.prior_source_evidence?{prior_source_evidence:original.section_context.prior_source_evidence}:{})};
const results=Object.fromEntries(Object.entries(run.unit_results).map(([id,r])=>[id,{...r,candidates:r.candidates.filter(c=>!c.disposition_reason?.startsWith('REPORTED_OCCURRENCE_UNVERIFIED:'))}]));
function build(version,budget){const c=reconstructSectionContext({manifest,unitResults:results,nextSequenceIndex:seq,currentUnit:original.source_unit,selectorVersion:version,limits:{...run.extraction_profile.limits,max_context_bytes:budget}}); const req={...original,preceding_context_checkpoint:c.checkpoint,section_context:c.packet};req.request_digest=modelRequestDigest(req);return {c,req,bytes:Buffer.byteLength(JSON.stringify(req))};}
let oldLimit=65536,old=build('ordered-section-context/2.0.0',oldLimit);
while(old.bytes>98304){oldLimit=Math.min(oldLimit-1,Buffer.byteLength(JSON.stringify(old.c.packet))-(old.bytes-98304));old=build('ordered-section-context/2.0.0',oldLimit);}
assert.deepEqual(old.req,original,'Historical selector request must remain exact');
const start=performance.now();let limit=65536,r=build(selector,limit),loops=0;
while(r.bytes>98304&&r.c.packet.candidates.length+r.c.packet.unresolved_references.length){limit=Math.min(limit-1,Buffer.byteLength(JSON.stringify(r.c.packet))-(r.bytes-98304));r=build(selector,limit);assert(++loops<100);}
assert(r.bytes<=98304);
assert(Buffer.byteLength(JSON.stringify(r.c.packet))<=65536);
if(seq===34) assert(r.c.packet.candidates.some(c=>c.candidate_id==='candidate:beeb99bdd91d108afdf2487a76753e477cd12b5b25605091c6f6273b24d05889'));
if(seq===41&&selector.endsWith('/3.1.0')) assert(r.c.packet.candidates.some(c=>c.candidate_id==='candidate:09c5fd30af45dfc419b9dc85e25fe566f0efc834b4452309e20b2408c7502701'));
console.log(JSON.stringify({seq,bytes:r.bytes,ms:performance.now()-start,items:r.c.packet.candidates.map(c=>({id:c.candidate_id,concept:c.concept_id,seq:c.sequence_index})),refusals:Object.fromEntries([...new Set(r.c.dependency_group_refusals.map(x=>x.reason))].map(reason=>[reason,r.c.dependency_group_refusals.filter(x=>x.reason===reason).length])),oldbytes:Buffer.byteLength(JSON.stringify(original))}));
}
