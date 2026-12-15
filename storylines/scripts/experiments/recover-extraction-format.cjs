'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {parseCodexJsonLines}=require('../../lib/storylines/codex-cli-model-provider');
const {requestFor,validateResult}=require('./run-metsera-full-background.cjs');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const hash=value=>createHash('sha256').update(value).digest('hex');

function correctFormat({output,request,changes}) {
  assert(Array.isArray(changes)&&changes.length,'FORMAT_RECOVERY_CHANGES_REQUIRED');
  const next=structuredClone(output),seen=new Set();
  for(const change of changes){
    assert(!seen.has(JSON.stringify(change)),'FORMAT_RECOVERY_DUPLICATE');seen.add(JSON.stringify(change));
    const group=next.group_outputs.find(g=>g.structural_group_id===change.structural_group_id)?.output;
    const source=request.groups.find(g=>g.structural_group.structural_group_id===change.structural_group_id);
    assert(group&&source,'FORMAT_RECOVERY_GROUP_REQUIRED');
    if(change.kind==='COMPACT_EVIDENCE_LABEL'){
      assert.deepEqual(Object.keys(change).sort(),['from','kind','structural_group_id','to']);
      assert(/^q[1-9][0-9]*[a-z]$/.test(change.from)&&/^q[1-9][0-9]*$/.test(change.to),'FORMAT_RECOVERY_LABEL_SHAPE');
      assert(Object.hasOwn(group.evidence_definitions,change.from)&&!Object.hasOwn(group.evidence_definitions,change.to),'FORMAT_RECOVERY_LABEL_COLLISION');
      let uses=0;
      for(const candidate of group.candidates)for(const [field,labels]of Object.entries(candidate.field_evidence)){
        assert(Array.isArray(labels)&&labels.every(label=>typeof label==='string'),'FORMAT_RECOVERY_COMPACT_LABELS_REQUIRED');
        candidate.field_evidence[field]=labels.map(label=>{if(label!==change.from)return label;uses++;return change.to;});
      }
      assert(uses>0,'FORMAT_RECOVERY_UNUSED_LABEL');
      group.evidence_definitions=Object.fromEntries(Object.entries(group.evidence_definitions).map(([key,value])=>[key===change.from?change.to:key,value]));
    }else{
      assert.equal(change.kind,'EMPTY_CONTEXT_COVERAGE','FORMAT_RECOVERY_KIND_INVALID');
      assert.deepEqual(Object.keys(change).sort(),['kind','source_unit_id','structural_group_id']);
      assert.equal(source.extraction_role,'CONTEXT_ONLY','FORMAT_RECOVERY_OWNED_SOURCE_REFUSED');
      assert(source.source_units.some(u=>u.source_unit_id===change.source_unit_id),'FORMAT_RECOVERY_SOURCE_REQUIRED');
      assert.equal(group.candidates.length,0,'FORMAT_RECOVERY_FACTS_REFUSED');
      assert.equal(group.unresolved_references.length,0,'FORMAT_RECOVERY_REFERENCES_REFUSED');
      assert.equal(Object.keys(group.evidence_definitions).length,0,'FORMAT_RECOVERY_EVIDENCE_REFUSED');
      const rows=group.member_coverage.filter(r=>r.source_unit_id===change.source_unit_id);
      assert.equal(rows.length,1,'FORMAT_RECOVERY_MEMBER_REQUIRED');
      assert.equal(rows[0].state,'COMPLETE','FORMAT_RECOVERY_ORIGINAL_STATE_REQUIRED');
      assert.deepEqual(rows[0].concept_ids,[],'FORMAT_RECOVERY_COVERED_CONCEPTS_REFUSED');
      rows[0].state='PARTIAL';
    }
  }
  return next;
}

function prepare({directory,role,changes,expectedOriginalSha256,expectedOutputSha256}) {
  const bytes=suffix=>fs.readFileSync(path.join(directory,role+suffix));
  const inputBytes=fs.readFileSync(path.join(directory,'inputs.json')),input=JSON.parse(inputBytes);
  const request=JSON.parse(bytes('.request.json')),reservation=JSON.parse(bytes('.reservation.json'));
  assert.equal(hash(inputBytes),reservation.source_inputs_sha256);
  assert.equal(hash(bytes('.request.json')),reservation.request_sha256);
  assert.deepEqual(request,requestFor(input,role));
  assert.equal(hash(bytes('.final.txt')),expectedOriginalSha256,'FORMAT_RECOVERY_ORIGINAL_CHANGED');
  const transport=JSON.parse(bytes('.transport.json'));assert.equal(transport.exitCode,0);
  const original=parseCodexJsonLines(transport.stdout,{nativeFinalState:'PRESENT',nativeFinalResponse:bytes('.final.txt').toString('utf8'),nativeFinalRequired:true});
  assert.throws(()=>validateResult(input,role,original.output,request),/^(?:Error: )?(?:COMPACT_DEFINITION_INVALID|COMBINED_CONTEXT_EMITTED_FACTS)$/);
  const parsed={...original,output:correctFormat({output:original.output,request,changes})};
  assert.equal(hash(JSON.stringify(parsed.output)),expectedOutputSha256,'FORMAT_RECOVERY_OUTPUT_CHANGED');
  const result={...parsed,...validateResult(input,role,parsed.output,request),elapsed_ms:transport.elapsed_ms};
  const receipt={schema:'extraction-format-recovery/1',role,original_sha256:expectedOriginalSha256,
    original_request_sha256:reservation.request_sha256,changes,repaired_sha256:expectedOutputSha256,
    result_sha256:hash(JSON.stringify(result)),fact_values_changed:false,evidence_quotations_changed:false,
    source_bytes_changed:false,provider_calls:0,fact_acceptance:false,human_review:'NOT_REVIEWED'};
  return {receipt,parsed,result};
}
function recover(options){
  const p=prepare(options),values={'.format-recovered-parsed.json':p.parsed,'.result.json':p.result,'.format-recovery.json':p.receipt};
  for(const suffix of Object.keys(values))assert(!fs.existsSync(path.join(options.directory,options.role+suffix)),'FORMAT_RECOVERY_OUTPUT_EXISTS');
  for(const [suffix,value]of Object.entries(values))saveExclusive(path.join(options.directory,options.role+suffix),value);
  return p.receipt;
}
function verifyRecovery({directory,role}){
  const receipt=JSON.parse(fs.readFileSync(path.join(directory,role+'.format-recovery.json')));
  const p=prepare({directory,role,changes:receipt.changes,expectedOriginalSha256:receipt.original_sha256,expectedOutputSha256:receipt.repaired_sha256});
  assert.deepEqual(receipt,p.receipt);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory,role+'.format-recovered-parsed.json'))),p.parsed);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory,role+'.result.json'))),p.result);
  return p;
}
module.exports={correctFormat,prepare,recover,verifyRecovery};
if(require.main===module)console.log(JSON.stringify(recover(JSON.parse(fs.readFileSync(process.argv[2])))));
