'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {randomUUID,createHash}=require('node:crypto');
const {appendGeneratedNarrativeRevision,appendEditedNarrativeRevision}=require('../../lib/storylines/ordinary-narrative-revision');
const root=path.resolve(__dirname,'../..');
const directory=path.join(root,'.extract-runs/metsera-original-reviewed-narrative-recovery-20261018/generated-proof');
const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name)));
const generated=read('local-generated-revision.json'),result=read('generated-result.json');
const parentPath=path.join(root,'.extract-runs/phase1c-preview-parent-v9.json'),bytes=fs.readFileSync(parentPath);
const parent=JSON.parse(bytes).state;
const original=appendGeneratedNarrativeRevision(parent,{
  request_id:generated.request_id,expected_narrative_head_id:null,
  storyline_release_id:generated.storyline_release_id,narrative_input:generated.narrative_input,
  model_run:result.model_run,draft:result.draft,actor_id:generated.actor_id,recorded_at:generated.recorded_at
});
assert.deepEqual(original.revision,generated);
const assertions=generated.assertions.map(({text,references})=>({text,references:structuredClone(references)}));
assert(assertions[0].text.startsWith('On 21 September 2025, Pfizer proposed'));
assertions[0].text=assertions[0].text.replace('On 21 September 2025, Pfizer proposed','Pfizer proposed on 21 September 2025');
const command={request_id:randomUUID(),expected_narrative_head_id:generated.narrative_revision_id,
  parent_narrative_revision_id:generated.narrative_revision_id,assertions,
  actor_id:'codex-local-draft-edit-proof',recorded_at:new Date().toISOString()};
const edited=appendEditedNarrativeRevision(original.state,command);
assert.equal(edited.revision.support_status,'DRAFT');
assert.equal(edited.revision.revision_kind,'EDITED');
assert.deepEqual(edited.state.releases,parent.releases);
assert.deepEqual(edited.state.narrative_revisions[generated.narrative_revision_id],generated);
assert.deepEqual(edited.revision.assertions.map(row=>row.references),generated.assertions.map(row=>row.references));
const replay=appendEditedNarrativeRevision(edited.state,command);
assert.equal(replay.replayed,true);assert.deepEqual(replay.state,edited.state);
assert.throws(()=>appendEditedNarrativeRevision(edited.state,{...command,request_id:randomUUID()}),/NARRATIVE_HEAD_STALE/);
assert.deepEqual(fs.readFileSync(parentPath),bytes);
const output=path.join(directory,'edited-proof.json');
fs.writeFileSync(output,JSON.stringify({command,revision:edited.revision,verification:{
  replay_exact:true,stale_head_refused:true,original_generated_revision_unchanged:true,
  citations_unchanged:true,accepted_facts_unchanged:true,support_status:'DRAFT',
  model_calls:0,database_writes:0,human_acceptance:false,
  original_parent_sha256:createHash('sha256').update(bytes).digest('hex')
}},null,2)+'\n',{flag:'wx',mode:0o600});
console.log(JSON.stringify({output,narrative_revision_id:edited.revision.narrative_revision_id}));
