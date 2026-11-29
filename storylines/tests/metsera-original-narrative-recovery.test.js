'use strict';

const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createSavedStorylineReadScopeReader}=require('../lib/server/storyline-read-scope');
const {prepareGroundedNarrativeInput}=require('../lib/storylines/grounded-narrative-input');
const directory=path.resolve(__dirname,'../.extract-runs/metsera-original-reviewed-narrative-recovery-20261018');
const parentPath=path.resolve(__dirname,'../.extract-runs/phase1c-preview-parent-v9.json');

test('recovered original Metsera release opens exactly three accepted facts without new acceptance',{
  skip:!fs.existsSync(path.join(directory,'narrative-input.json'))||!fs.existsSync(parentPath)
    ?'Local recovered original release fixture is unavailable':false
},async()=>{
  const entry=JSON.parse(fs.readFileSync(parentPath,'utf8')),before=structuredClone(entry);
  const saved=JSON.parse(fs.readFileSync(path.join(directory,'narrative-input.json'),'utf8'));
  assert.equal(saved.storyline_release_id,'storyline-release:2a7148abfa7df30bddf0b3ce77e4084859fb386b03755749307667f5398900aa');
  const reader=createSavedStorylineReadScopeReader({directory,reviewStore:{
    readByStorylineReleaseId:async id=>id===saved.storyline_release_id?entry:null}});
  const reopened=await prepareGroundedNarrativeInput({reader,storyline_release_id:saved.storyline_release_id});
  assert.deepEqual(reopened,saved);assert.equal(reopened.facts.length,3);assert.equal(reopened.evidence.length,3);
  assert.equal(entry.state.analysis_snapshot.admission_scope.governed_source_unit_ids.length,2);
  assert(reopened.evidence.every(row=>entry.state.analysis_snapshot.admission_scope.governed_source_unit_ids.includes(row.source_unit_id)));
  assert.deepEqual(entry,before);
  await assert.rejects(()=>reader.read({storyline_release_id:'storyline-release:'+'f'.repeat(64)}),/RELEASE_NOT_FOUND/);
});

test('retained real generated draft replays into a local DRAFT without changing acceptance', {
  skip: !fs.existsSync(path.join(directory, 'generated-proof/local-generated-revision.json'))
    || !fs.existsSync(parentPath) ? 'Local generated proof is unavailable' : false
}, async () => {
  const { appendGeneratedNarrativeRevision } = require('../lib/storylines/ordinary-narrative-revision');
  const { generateGroundedNarrative } = require('../lib/storylines/grounded-narrative-generation');
  const { createCodexCliModelProvider } = require('../lib/storylines/codex-cli-model-provider');
  const { createFileCodexCliResponseJournal } = require('../lib/storylines/codex-cli-response-journal');
  const proof = path.join(directory, 'generated-proof');
  const read = name => JSON.parse(fs.readFileSync(path.join(proof, name)));
  const result = read('generated-result.json'), revision = read('local-generated-revision.json');
  const state = JSON.parse(fs.readFileSync(parentPath)).state, before = structuredClone(state);
  const input = revision.narrative_input;
  const provider = createCodexCliModelProvider({
    journal: createFileCodexCliResponseJournal({ directory: path.join(proof, 'responses') }),
    transport: async () => { throw new Error('Retained proof must never call the model'); }
  });
  assert.deepEqual(await generateGroundedNarrative({ input, provider,
    generated_at: result.model_run.generated_at }), result);
  assert.equal(provider.liveCallCount, 0);
  assert.equal(provider.replayCallCount, 1);
  const command = { request_id: revision.request_id, expected_narrative_head_id: null,
    storyline_release_id: input.storyline_release_id, narrative_input: input,
    model_run: result.model_run, draft: result.draft, actor_id: revision.actor_id,
    recorded_at: revision.recorded_at };
  const appended = appendGeneratedNarrativeRevision(state, command);
  assert.deepEqual(appended.revision, revision);
  assert.equal(revision.support_status, 'DRAFT');
  assert.equal(result.draft.semantic_review, 'NOT_REVIEWED');
  assert.equal(result.draft.assertions.length, 3);
  assert.deepEqual(appended.state.releases, before.releases);
  assert.deepEqual(state, before);
  assert.equal(appendGeneratedNarrativeRevision(appended.state, command).replayed, true);
  const editPath=path.join(proof,'edited-proof.json');
  if(fs.existsSync(editPath)){
    const {appendEditedNarrativeRevision}=require('../lib/storylines/ordinary-narrative-revision');
    const savedEdit=JSON.parse(fs.readFileSync(editPath));
    const edited=appendEditedNarrativeRevision(appended.state,savedEdit.command);
    assert.deepEqual(edited.revision,savedEdit.revision);
    assert.equal(edited.revision.support_status,'DRAFT');
    assert.deepEqual(edited.state.narrative_revisions[revision.narrative_revision_id],revision);
    assert.deepEqual(edited.state.releases,state.releases);
    assert.deepEqual(edited.revision.assertions.map(row=>row.references),revision.assertions.map(row=>row.references));
    assert.deepEqual(appendEditedNarrativeRevision(edited.state,savedEdit.command).state,edited.state);
    assert.throws(()=>appendEditedNarrativeRevision(edited.state,{...savedEdit.command,
      request_id:'123e4567-e89b-42d3-a456-426614174999'}),/NARRATIVE_HEAD_STALE/);
  }
});
