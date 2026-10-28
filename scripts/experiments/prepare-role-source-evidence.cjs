'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { loadLocalSourceBundle } = require('../../lib/storylines/local-source-bundle');
const { PROPOSAL_ORIGIN_PROCESS_PROFILE: profile } = require('../../lib/storylines/phase2-proposal-origin-profile');
const { selectRoleSourceEvidence } = require('../../lib/storylines/role-source-evidence-selection');
const { saveExclusive } = require('./run-metsera-output-pilot.cjs');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function prepare(sourceDirectory, destination) {
  if (!path.isAbsolute(sourceDirectory) || !path.isAbsolute(destination) || fs.existsSync(destination)) {
    throw new Error('ROLE_SOURCE_PREPARATION_NEW_ABSOLUTE_DESTINATION_REQUIRED');
  }
  const sourceFile = path.join(sourceDirectory, 'local-source-bundle.json');
  const sourceHash = sha(fs.readFileSync(sourceFile));
  const loaded = loadLocalSourceBundle({ directory: sourceDirectory });
  const { bundle } = loaded;
  const input = { transaction_id: bundle.transaction_id, admission_set_id: bundle.admission_set_id,
    ordered_section: bundle.ordered_section, extraction_prompt_version: '1.3.0' };
  const receipt = selectRoleSourceEvidence({ input, profile, admission: {
    sourceUnits: bundle.source_units,
    documentBytes: new Map([[bundle.ordered_section.document_id, loaded.readCanonicalBytes()]]) } });
  if (sha(fs.readFileSync(sourceFile)) !== sourceHash) throw new Error('ROLE_SOURCE_PREPARATION_INPUT_CHANGED');
  fs.mkdirSync(destination, { mode: 0o700 });
  saveExclusive(path.join(destination, 'retrieval.json'), receipt);
  if (receipt.persistent_source_evidence) saveExclusive(path.join(destination, 'selection.json'), receipt.persistent_source_evidence);
  saveExclusive(path.join(destination, 'preparation.json'), { schema: 'storylines-role-source-preparation/1.0.0',
    source_file: sourceFile, source_sha256: sourceHash, source_bundle_id: bundle.bundle_id,
    selection_id: receipt.selection_id, state: receipt.state,
    retrieval_sha256: sha(fs.readFileSync(path.join(destination, 'retrieval.json'))),
    selection_sha256: receipt.persistent_source_evidence ? sha(fs.readFileSync(path.join(destination, 'selection.json'))) : null,
    provider_calls: 0, run_started: false, server_profile_enabled: false });
  if (sha(fs.readFileSync(sourceFile)) !== sourceHash) throw new Error('ROLE_SOURCE_PREPARATION_INPUT_CHANGED');
  return { directory: destination, state: receipt.state, matched_units: receipt.matches.length,
    selection_id: receipt.selection_id, provider_calls: 0 };
}

if (require.main === module) {
  try { console.log(JSON.stringify(prepare(process.argv[2], process.argv[3]))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { prepare };
