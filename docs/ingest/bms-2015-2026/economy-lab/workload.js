'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {canonicalJson} = require('../../../../lib/canonical-v2/canonical-bytes');
const {callIdentity, resumableInvocations, invocationId} = require('../../../../lib/product/attempt-resume');
const {readFactLines} = require('../../../../lib/product/fact-lines');
const {isUsageLimitError} = require('../../../../lib/llm-cli-client');
const {withExactSpanReferences} = require('../../../../lib/product/span-text-references');
const {spans,bytes}=require('./encoding');
const gold=require('../evidence-index.json');
const digest = v => createHash('sha256').update(v).digest('hex');
const total = rows => rows.reduce((a,b)=>a+b,0);
const fingerprint = (request, model='sonnet-v4') => digest(model+'\n'+callIdentity({callKind:request.call_kind,promptVersion:request.prompt_version,request}));
const size = v => Buffer.byteLength(v.system)+bytes(v.message);
const method = (id,hypothesis,test,decision,reason,observations) => ({id,hypothesis,domain:'workload or evidence assembly',test,decision,reason,observations});
const sourceCases = (records,fn) => records.map(r=>({deal:r.deal,section:r.section,...fn(r)}));

async function workloadTrials(records) {
  const results=[];
  const ext=records.map(r=>r.messages.EXTRACTION), route=records.map(r=>r.messages.ROUTING);
  const wire=ext.map(size);
  const record=(...args)=>results.push(method(...args));

  const seenBlocks=new Set(), stableKeys=['instruction','scope_instruction','component_instruction','conclusion_instruction','cross_section_target_contracts'];
  let candidate=0, repeated=0;
  for (const {message} of ext) {
    const block=JSON.stringify(Object.fromEntries(stableKeys.map(k=>[k,message[k]])));
    candidate+=Buffer.byteLength(block);
    if(seenBlocks.has(digest(block))) repeated+=Buffer.byteLength(block);
    seenBlocks.add(digest(block));
  }
  record('stable-prefix','Group identical instructions and global vocabulary into one cacheable prefix',
    'Hash the actual proposed stable prefix in seven first-pass requests, preserving exact order and values. Count bytes eligible after first occurrence. No provider cache traffic observed.',
    'provider-dependent','Hosted prefix cache eligibility, TTL, minimum size, and read/write accounting determine actual savings.',
    {calls:ext.length,distinct_prefixes:seenBlocks.size,total_prefix_bytes:candidate,eligible_repeat_bytes:repeated});

  // Separate simultaneous requests from persisted results: each promise is
  // evicted when it settles, including failures. Do not share across configs.
  const inFlight=new Map();
  let executions=0;
  function dispatch(key) {
    if(inFlight.has(key)) return inFlight.get(key);
    const work=Promise.resolve().then(()=>{executions++;return key;}).finally(()=>inFlight.delete(key));
    inFlight.set(key,work);
    return work;
  }
  const keys=ext.map(x=>fingerprint(x.message)), pairKeys=keys.flatMap(k=>[k,k]);
  assert.deepEqual(await Promise.all(pairKeys.map(dispatch)),pairKeys);
  const afterPairs=executions;
  await dispatch(keys[0]);
  assert.equal(executions,afterPairs+1);
  record('singleflight','Coalesce simultaneous identical requests under one in-flight promise',
    'Replay each captured extraction twice concurrently in memory. Then run one after completion to ensure no persistent hit.',
    'candidate','Needs worker coordination and subscriber cancellation semantics. The duplicate arrivals are injected.',
    {workload:'two simultaneous copies per extracted section',arrivals:pairKeys.length,dispatches:afterPairs,uncoalesced:pairKeys.length,after_eviction_dispatches:executions-afterPairs});

  const identityCases=sourceCases(records,r=>{
    const req=r.messages.EXTRACTION.message, packed=withExactSpanReferences(req);
    const stored=fingerprint(packed), changed=structuredClone(req);
    changed.source_closure.operative[0].exact_text+=' Changed exception.';
    assert.notEqual(fingerprint(withExactSpanReferences(changed)),stored);
    return {old_lookup_miss:fingerprint(req)!==stored,prepared_lookup_hit:fingerprint(withExactSpanReferences(req))===stored,changed_evidence_miss:true,other_model_miss:fingerprint(packed,'other-model')!==stored};
  });
  record('resume-identity','Resume an interrupted compact extraction under its actual wire identity',
    'Rebuild each packed request. Compare inline and prepared lookup keys against a recorded wire key, then mutate a source exception and model.',
    'supported-default','A real integration defect was repaired. The provider/resume regression also exercises a stored response with zero extra provider calls.',
    {cases:identityCases});

  const reused=new Set();
  let work=0;
  for(const row of records) {
    const original=row.source;
    for(const [doc,version] of [[original,'parser-1'],[original,'parser-1'],[original,'parser-2'],[original+'\nAmended.','parser-1']]) {
      const key=digest(doc)+'|'+version;
      if(!reused.has(key)){reused.add(key);work++;}
    }
  }
  record('source-preparation-cache','Content-address canonical preprocessing while retaining source/version-specific provenance',
    'Per real source inject a mirror, parser revision, and changed source. Cache a body digest plus parser revision in memory.',
    'candidate','Only preprocessing may be shared. URL, accession and transaction provenance still belong to each admitted submission.',
    {scenario_submissions:4*records.length,distinct_preparations:work,verified_mirror_hits:4*records.length-work});

  const incremental=sourceCases(records,r=>{
    const old=Object.values(r.messages).map(x=>x.message);
    const next=old.map(m=>m.call_kind==='EXTRACTION'?{...m,schema_revision:m.schema_revision+'/exercise'}:m);
    return {dirty_kinds:next.filter((m,i)=>fingerprint(m)!==fingerprint(old[i])).map(m=>m.call_kind),
      preserved_stage_bytes:total(old.map((m,i)=>fingerprint(m)===fingerprint(next[i])?size(r.messages[m.call_kind]):0))};
  });
  record('stage-invalidation','Invalidate only stages whose full input changed when the extraction schema is revised',
    'Change the extraction schema revision in a replay of each three-stage request set; compare complete stage fingerprints.',
    'candidate','Applies to this isolated revision. A legal schema change that also changes routing contracts must invalidate routing.',
    {cases:incremental});

  const gateCases=sourceCases(records,r=>{
    const request=r.messages.EXTRACTION, actual=size(request);
    const threshold=200000;
    return {threshold_bytes:threshold,owned_bytes:Buffer.byteLength(request.message.source_closure.full_section.exact_text),serialized_bytes:actual,
      small_section_would_admit:Buffer.byteLength(request.message.source_closure.full_section.exact_text)<=threshold,
      exact_wire_would_admit:actual<=threshold};
  });
  record('wire-admission','Budget from the assembled request instead of its owned section length',
    'Apply an explicit experimental 200,000-byte admission ceiling before dispatch, including instructions, source references and contracts.',
    'candidate','A byte gate can enforce a byte allowance. Token windows and subscription consumption need a model-specific meter.',
    {cases:gateCases});

  const common={};
  for(const k of Object.keys(route[0].message)) if(route.every(r=>canonicalJson(r.message[k])===canonicalJson(route[0].message[k]))) common[k]=route[0].message[k];
  const items=route.map((r,index)=>({input_id:records[index].deal,rest:Object.fromEntries(Object.entries(r.message).filter(([k])=>!Object.hasOwn(common,k)))}));
  items.forEach((row,i)=>assert.deepEqual({...common,...row.rest},route[i].message));
  record('batch-routing','Batch several independent routing jobs under one shared vocabulary and tag each response',
    'Build an actual batch envelope, assign stable input keys, and reassemble every original routing message. Include the one system prompt.',
    'defer','A model still needs to route each deal independently; cross-deal leakage and partial failure have not been evaluated.',
    {individual_wire_bytes:total(route.map(size)),batch_wire_bytes:bytes({common,items})+Buffer.byteLength(route[0].system),items:items.length,shared_fields:Object.keys(common),exact_round_trip:true});

  // A declared limit event is injected for the first five ticks, then clears.
  // The clock is virtual; no real user quota, sleeps or provider calls.
  const limit=new Error("You've hit your usage limit");
  assert.equal(isUsageLimitError(limit),true);
  function quotaTrace(pause) {
    let calls=0,limitErrors=0,completed=0;
    for(let tick=0;completed<records.length;tick++) {
      calls++;
      if(tick<5){limitErrors++; if(pause && isUsageLimitError(limit))tick=4;}
      else completed++;
    }
    return {attempts:calls,limit_errors:limitErrors,completed};
  }
  record('quota-circuit','Honor a known quota reset boundary before resending queued work',
    'Injected five unavailable virtual ticks; compare immediate polls with one initial attempt then resumption at the supplied reset.',
    'keep-existing','This scenario assumes an explicit trustworthy reset; no user quota or retry frequency was measured.',
    {blind_retry:quotaTrace(false),reset_aware:quotaTrace(true)});

  const descriptors=sourceCases(records,r=>{
    const ops=r.messages.EXTRACTION.message.source_closure.operative;
    const count=Math.min(ops.length,64);
    const failed=Math.max(1,Math.ceil(count/2)), token='trial-'+r.deal;
    const history=[{attempt_token:token,error:{code:'THIN_ANSWER',part:{part:failed,of:count,mode:'thin',thin_parts:[failed]}}}];
    const permitted=resumableInvocations(history);
    const parts=ops.slice(0,count).map((op,i)=>({n:i+1,bytes:bytes(op),reusable:permitted.has(invocationId(token+':part-'+(i+1),'EXTRACTION'))}));
    return {injected_parts:count,failed_part:failed,preserved_parts:parts.filter(p=>p.reusable).length,
      all_owned_part_bytes:total(parts.map(p=>p.bytes)),retry_owned_part_bytes:total(parts.filter(p=>!p.reusable).map(p=>p.bytes))};
  });
  record('selective-part-retry','Retry only failed split parts after an identified thin answer',
    'Partition each captured operative list one span per simulated part, fail its middle part, execute the product resume eligibility predicate; input sizes exclude shared overhead.',
    'keep-existing','Part grouping and failure are injected; actual failed-part frequency is unknown.',
    {cases:descriptors});

  const demand=sourceCases(records,r=>{
    const req=r.messages.EXTRACTION.message,c=req.source_closure,refs=c.cross_references,defs=c.definitions;
    const menu=s=>({span_id:s.span_id,start_byte:s.start_byte,end_byte:s.end_byte,preview:s.exact_text?.slice(0,65)});
    const first={...req,source_closure:{...c,cross_references:refs.map(menu),definitions:defs.map(menu)}};
    // The second request includes the recoverable text and initial section so
    // a stateless provider has the full material and can finish the extraction.
    return {baseline_bytes:size(r.messages.EXTRACTION),first_turn_bytes:bytes(first)+Buffer.byteLength(r.messages.EXTRACTION.system),
      two_turn_full_recovery_bytes:bytes(first)+Buffer.byteLength(r.messages.EXTRACTION.system)+size(r.messages.EXTRACTION),
      deferred_spans:refs.length+defs.length};
  });
  record('demand-loading','Offer a reference menu and fetch full evidence on a second stateless turn',
    'Build menus from real reference and definition spans; charge both initial and full final stateless prompts in the complete-recovery case.',
    'defer','Lower first-turn input can become a larger total if the reader requests the missing material.',
    {cases:demand});

  const routed=sourceCases(records,r=>{
    const req=r.messages.EXTRACTION.message,allowed=new Set(req.family_contracts.map(x=>x.family_key));
    const targets=Object.fromEntries(Object.entries(req.cross_section_target_contracts).filter(([k])=>allowed.has(k)));
    return {removed_target_families:Object.keys(req.cross_section_target_contracts).filter(k=>!allowed.has(k)),baseline_bytes:bytes(req),restricted_bytes:bytes({...req,cross_section_target_contracts:targets})};
  });
  record('prune-target-domains','Restrict permissible cross-section link targets to locally routed families',
    'Build the restricted target vocabulary from each routed request; inspect lost family names and the RayzeBio fee cross-reference.',
    'reject','RayzeBio §8.2 routes to termination and refers to §8.3 fee terms. The fee family disappears from the available targets.',
    {cases:routed});

  const located=sourceCases(records,r=>{
    const buf=Buffer.from(r.source),src=gold.deals.find(x=>x.deal===r.deal);
    let single=0,multiple=0,selected=0,wrongFirst=0;
    for(const ex of src.excerpts) {
      const needle=Buffer.from(ex.text);const first=buf.indexOf(needle);assert.ok(first>=0);
      if(buf.indexOf(needle,first+needle.length)<0) single++; else multiple++;
      if(ex.spans.some(([start])=>start===first))selected++; else wrongFirst++;
    }
    return {excerpts:src.excerpts.length,unique_auto_locators:single,ambiguous_require_selected_range:multiple,first_hit_agrees:selected,first_hit_misattributes:wrongFirst};
  });
  record('quote-location-gate','Automatically locate unique canonical quotations and escalate repeats to source-coordinate selection',
    'Find all exact UTF-8 occurrences of each independently pinned research excerpt. Compare the first hit with the selected operative locations.',
    'candidate','Text search can automate unique location. Multiple matches need the pinned role and range.',
    {cases:located});

  const schedule=order=>{
    const lanes=[0,0];
    for(const work of order){const i=lanes[0]<=lanes[1]?0:1;lanes[i]+=work;}
    return {lanes,makespan_proxy:Math.max(...lanes),total_bytes:total(lanes)};
  };
  record('size-aware-scheduling','Schedule larger materialized packets first to reduce an idle final worker',
    'Place seven actual packet sizes on two virtual workers at equal rate, comparing current order with longest-processing-time-first.',
    'queue-only','Elapsed time is only a proxy proportional to bytes; output length, rate-limit queues and model thinking vary.',
    {input_order:schedule(wire),largest_first:schedule([...wire].sort((a,b)=>b-a))});

  const privateRegistry=sourceCases(records,r=>{
    const req=r.messages.EXTRACTION.message;
    const reference={...req};const registry={};
    for(const key of ['family_contracts','table_shapes','response_contract']){
      registry[key]=req[key];reference[key]={registry_digest:digest(canonicalJson(req[key]))};
    }
    const restored={...reference,...registry};assert.deepEqual(restored,req);
    return {baseline_bytes:bytes(req),digest_only_bytes:bytes(reference),registry_sidecar_bytes:bytes(registry),
      required_registry_keys:Object.keys(registry),wire_alone_contains_family_contracts:Array.isArray(reference.family_contracts)};
  });
  record('external-schema-registry','Replace legal output contracts with content-addressed registry pointers',
    'Remove three real schema payloads, measure digest-only bytes and sidecar size, and prove that local sidecar restoration is required.',
    'reject','The isolated CLI has no registry retrieval tool. A digest does not supply the missing vocabulary.',
    {cases:privateRegistry});

  const checked=sourceCases(records,r=>{
    // Perturb one substantive phrase in each captured section without changing
    // any other input field. SHA-based keys detect changes that title reuse misses.
    const req=r.messages.EXTRACTION.message;
    const revised=structuredClone(req);
    revised.source_closure.operative[0].exact_text+=' Except in the event of written consent.';
    const cheap=(m)=>m.source_closure.section_reference+'|'+m.family_contracts[0].family_key;
    return {same_title_key:cheap(req)===cheap(revised),same_full_key:fingerprint(req)===fingerprint(revised),same_section_ref:req.source_closure.section_reference===revised.source_closure.section_reference};
  });
  record('semantic-answer-cache','Reuse prior answers for another contract with the same section title and routing',
    'Inject a new written-consent exception into each owned section with all routing and heading fields held fixed. Compare coarse and complete input keys.',
    'reject','Matching titles and families do not preserve legal exceptions. A cross-run replay additionally needs model, schema, sources and version provenance.',
    {cases:checked});

  const relocations=sourceCases(records,r=>{
    const src=Buffer.from(r.source), preamble=Buffer.from('Amended cover page.\n');
    const revised=Buffer.concat([preamble,src]);
    const pinned=gold.deals.find(x=>x.deal===r.deal).excerpts;
    let tested=0, relocated=0, ambiguous=0, changedRejected=0;
    for(const ex of pinned) for(const [a,b] of ex.spans) {
      const left=Math.max(a-40,0), right=Math.min(b+40,src.length);
      const context=src.subarray(left,right), start=revised.indexOf(context);
      tested++;
      if(start<0 || revised.indexOf(context,start+1)>=0) {ambiguous++;continue;}
      const after=start+(a-left);
      assert.equal(after,a+preamble.length);
      assert.ok(revised.subarray(after,after+b-a).equals(Buffer.from(ex.text)));
      relocated++;
      const damaged=Buffer.from(revised);
      damaged[after]^=1;
      if(damaged.indexOf(context)<0) changedRejected++;
    }
    return {pinned_ranges:tested,unique_relocations:relocated,ambiguous_contexts:ambiguous,changed_quote_rejected:changedRejected};
  });
  record('citation-relocation','Relocate previously accepted citations across an edited document using distinct surrounding context',
    'Inject a new cover line into each agreement. Require a unique match for the original quote plus 40 raw bytes on either side, then corrupt one target byte.',
    'candidate','A relocated quotation still belongs to the new document version and demands review of surrounding terms. The edit scenario is synthetic.',
    {cases:relocations});

  const allocations=sourceCases(records,r=>{
    const c=r.messages.EXTRACTION.message.source_closure, rows=spans(c).map(v=>v.span).filter(s=>typeof s.exact_text==='string');
    const buf=Buffer.from(r.source);
    let identical=0;
    for(const span of rows) {
      const separate=Buffer.from(r.source).subarray(span.start_byte,span.end_byte);
      const shared=buf.subarray(span.start_byte,span.end_byte);
      assert.ok(shared.equals(separate));
      if(shared.equals(Buffer.from(span.exact_text))) identical++;
    }
    return {span_reads:rows.length,per_span_utf8_conversion_bytes:buf.length*rows.length,shared_utf8_conversion_bytes:buf.length,byte_identical_reads:rows.length,verbatim_span_matches:identical};
  });
  record('shared-byte-buffer','Reuse one canonical UTF-8 buffer while validating multiple source excerpts locally',
    'Execute both per-span and per-document UTF-8 conversion; compare each byte slice and count input bytes converted.',
    'candidate','This saves local conversion and allocation. Actual CPU time depends on runtime and concurrency; no subscription saving is claimed.',
    {cases:allocations});

  const lineControl=sourceCases(records,r=>{
    const pinned=gold.deals.find(e=>e.deal===r.deal).excerpts.slice(0,3);
    const lines=pinned.map((ex,i)=>JSON.stringify({line:'proposal',client_ref:'exercise-'+i,statement:ex.text}));
    const truncated=lines.slice(0,2).join('\n')+'\n'+lines[2].slice(0,-5);
    const {response,lines:meta}=readFactLines(truncated,{truncated:true});
    assert.deepEqual(response.proposals.map(p=>p.statement),pinned.slice(0,2).map(ex=>ex.text));
    return {sent_lines:3,whole_recovered:response.proposals.length,broken_tail_detected:meta.broken_last_line,missing_coverage_trailer:!meta.trailer};
  });
  return {methods:results,controls:[{id:'truncated-lines',parent:'fact-lines',test:'Injected malformed final JSON line after two complete lines carrying actual SEC excerpts; no synthetic row represents a provider answer.',cases:lineControl}]};
}
module.exports={workloadTrials};
