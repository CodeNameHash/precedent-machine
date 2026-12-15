'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { createFilePhase1AStore } = require('../../lib/storylines/phase1a-store');
const { createSourceAuditExtractionContext } = require('../../lib/storylines/source-audit-extraction-context');
const { modelRequestDigest } = require('../../lib/storylines/phase1a-model-provider');
const { saveExclusive } = require('./run-metsera-output-pilot.cjs');
const root = path.resolve(__dirname, '../..');
const bytes = value => Buffer.byteLength(JSON.stringify(value));
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const pilots = {
  kcs: 'kcs-extraction-only-continuation-20261019', qts: 'qts-extraction-completion-20261019',
  tiffany: 'tiffany-extraction-only-continuation-20261019', inphi: 'inphi-marvell-2020-source-evaluation-yxLSxI',
  taleo: 'taleo-reconciliation-only-20261019'
};
function measure() {
  return Object.entries(pilots).map(([deal, directory]) => {
    const source = path.join(root, '.extract-runs', directory, 'analysis');
    const file = path.join(source, 'phase1a-analysis.json'), before = sha(fs.readFileSync(file));
    const store = createFilePhase1AStore({ directory: source, readOnly: true });
    const selected = JSON.parse(fs.readFileSync(path.join(root, '.extract-runs', `${deal}-selected-audit-source-package-20261019/analysis/phase1a-analysis.json`)));
    const run = store.getRun(Object.keys(selected.runs)[0]);
    if (!run || run.status !== 'ready') throw Error('EXACT_READY_RUN_REQUIRED');
    const snapshot = store.getSnapshot(run.analysis_snapshot_id), records = store.listModelRuns(run.analysis_run_id);
    const selection = JSON.parse(fs.readFileSync(path.join(root, '.extract-runs', `${deal}-role-source-evidence-preparation-20261019/selection.json`)));
    const proof = createSourceAuditExtractionContext({ persistent_source_evidence: selection }, records);
    for (const row of proof.requests) {
      if (modelRequestDigest({ ...proof.common_request, ...row.request }) !== records.find(record => record.model_run_id === row.model_run_id).request_digest) throw Error('REQUEST_RECONSTRUCTION_FAILED');
    }
    if (sha(fs.readFileSync(file)) !== before) throw Error('INPUT_CHANGED');
    const full = { version: proof.version, selection, requests: records.filter(record => record.status === 'COMPLETED' && record.request?.purpose === 'source-unit-extraction')
      .map(record => ({ model_run_id: record.model_run_id, request: record.request })) };
    return { deal, catalogue_file: file, catalogue_sha256: before, run_id: run.analysis_run_id,
      snapshot_id: snapshot.analysis_snapshot_id, source_units: run.completed_source_unit_ids.length,
      completed_extraction_requests: proof.requests.length, snapshot_bytes: bytes(snapshot),
      full_request_proof_bytes: bytes(full), shared_fields_proof_bytes: bytes(proof),
      snapshot_plus_shared_proof_bytes: bytes(snapshot) + bytes(proof),
      below_64_mib_for_single_snapshot: bytes(snapshot) + bytes(proof) < 64 * 1024 * 1024,
      shared_field_names: Object.keys(proof.common_request) };
  });
}
if (require.main === module) {
  const receipt = { schema: 'audit-context-storage-measurement/1', provider_calls: 0,
    scope: 'Encoding measurement of retained historical requests only. No old request is claimed to have used persistent evidence. New role-context and future candidate volumes are not measured by these historical sizes.',
    storage_limits: { catalogue_bytes: 64 * 1024 * 1024, object_and_rehydrated_record_bytes: 256 * 1024 * 1024 },
    caveat: 'Single-snapshot measurements are not bounds on all retained checkpoints or a future whole store. Existing store limits must still refuse overflow without truncation.',
    pilots: measure() };
  saveExclusive(path.join(root, '.extract-runs/audit-context-storage-measurement-20261019.json'), receipt);
  console.log(JSON.stringify(receipt));
}
module.exports = { measure };
