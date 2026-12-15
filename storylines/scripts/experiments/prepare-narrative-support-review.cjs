'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { appendGeneratedNarrativeRevision, appendEditedNarrativeRevision }
  = require('../../lib/storylines/ordinary-narrative-revision');
const { prepareNarrativeSupportReview }
  = require('../../lib/storylines/narrative-support-review');

function prepare() {
  const root = path.resolve(__dirname, '../..');
  const directory = '.extract-runs/metsera-original-reviewed-narrative-recovery-20261018/generated-proof/';
  const hashes = {};
  function read(file) {
    const bytes = fs.readFileSync(path.join(root, file));
    hashes[file] = createHash('sha256').update(bytes).digest('hex');
    return JSON.parse(bytes);
  }
  const parent = read('.extract-runs/phase1c-preview-parent-v9.json').state;
  const generated = read(directory + 'local-generated-revision.json');
  const result = read(directory + 'generated-result.json');
  const edit = read(directory + 'edited-proof.json');
  assert.equal(hashes['.extract-runs/phase1c-preview-parent-v9.json'],
    edit.verification.original_parent_sha256);
  const original = appendGeneratedNarrativeRevision(parent, {
    request_id: generated.request_id, expected_narrative_head_id: null,
    storyline_release_id: generated.storyline_release_id, narrative_input: generated.narrative_input,
    model_run: result.model_run, draft: result.draft, actor_id: generated.actor_id,
    recorded_at: generated.recorded_at
  });
  assert.deepEqual(original.revision, generated);
  const edited = appendEditedNarrativeRevision(original.state, edit.command);
  assert.deepEqual(edited.revision, edit.revision);
  const request = prepareNarrativeSupportReview({ state: edited.state,
    narrative_revision_id: edited.revision.narrative_revision_id });
  return { state: edited.state, request, source_file_hashes: hashes };
}

module.exports = { prepare };
if (require.main === module) {
  const { request, source_file_hashes } = prepare();
  process.stdout.write(JSON.stringify({ request, source_file_hashes,
    model_calls: 0, support_review: 'NOT_RUN', human_acceptance: false,
    publication: false, qualification: false }, null, 2) + '\n');
}
