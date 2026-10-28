'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { loadLocalSourceBundle } = require('../../lib/storylines/local-source-bundle');
const { createPhase1AAnalysis } = require('../../lib/storylines/phase1a-analysis');
const { createModelProvider } = require('../../lib/storylines/phase1a-model-provider');
const { createCodexCliModelProvider } = require('../../lib/storylines/codex-cli-model-provider');
const { deriveOrdinaryRoleSourceSelection } = require('../../lib/storylines/ordinary-role-source-selection');
const { PROPOSAL_ORIGIN_PROCESS_PROFILE } = require('../../lib/storylines/phase2-proposal-origin-profile');
const { saveExclusive } = require('./run-metsera-output-pilot.cjs');
const root = path.resolve(__dirname, '../..');
const sha = value => createHash('sha256').update(value).digest('hex');

async function main() {
  const selectionVersion = process.argv[2] || 'ordinary-role-source-selection/1';
  assert(['ordinary-role-source-selection/1', 'ordinary-role-source-selection/2'].includes(selectionVersion));
  const profileVersion = process.argv[3] || '2.9.0';
  assert(['2.9.0', '2.10.0'].includes(profileVersion));
  const profile = profileVersion === '2.9.0' ? PROPOSAL_ORIGIN_PROCESS_PROFILE
    : require('../../lib/storylines/phase2-reported-occurrence-profile').REPORTED_OCCURRENCE_PROCESS_PROFILE;
  const caseKey = process.argv[4] || null;
  const promptVersion = process.argv[5] || '1.3.0';
  assert(['1.3.0', '1.4.0'].includes(promptVersion));
  const sourceFile = path.join(root, '.extract-runs/proposal-origin-source-cases-20261019/source-packets.json');
  const sourceBytes = fs.readFileSync(sourceFile);
  const allPackets = JSON.parse(sourceBytes).packets;
  assert(caseKey === null || allPackets.some(packet => packet.case_key === caseKey), 'CASE_UNKNOWN');
  const packets = caseKey === null ? allPackets : allPackets.filter(packet => packet.case_key === caseKey);
  const destination = path.join(root, '.extract-runs/proposal-origin-ordinary-requests-20261019'
    + (selectionVersion.endsWith('/2') ? '-v2' : '')
    + (profileVersion === '2.10.0' ? '-profile210' : '') + (caseKey ? `-${caseKey}` : '')
    + (promptVersion === '1.4.0' ? '-prompt14' : ''));
  assert(!fs.existsSync(destination), 'DESTINATION_EXISTS');
  const baseline = JSON.parse(fs.readFileSync(path.join(root,
    '.extract-runs/inphi-proposal-origin-development-20261019/frozen.json')));
  const results = [];
  fs.mkdirSync(destination, { mode: 0o700 });
  for (const packet of packets) {
    const deal = packet.case_key.split('-')[0];
    const directory = path.join(root, `.extract-runs/${deal}-selected-audit-source-package-20261019`);
    const loaded = loadLocalSourceBundle({ directory });
    const { bundle } = loaded;
    assert.equal(bundle.bundle_id, packet.source_bundle_id);
    assert.equal(sha(loaded.readCanonicalBytes()), packet.canonical_sha256);
    const selection = deriveOrdinaryRoleSourceSelection({ directory, extractionProfile: PROPOSAL_ORIGIN_PROCESS_PROFILE,
      extractionPromptVersion: '1.3.0', assessmentPartition: 'DEVELOPMENT', selectionVersion });
    const index = bundle.ordered_section.source_unit_ids.indexOf(packet.current_source_unit_id);
    assert(index >= 0);
    const input = { transaction_id: bundle.transaction_id, admission_set_id: bundle.admission_set_id,
      extraction_prompt_version: promptVersion, ordered_section: bundle.ordered_section,
      extraction_profile_id: profile.profile_id, source_bundle_id: bundle.bundle_id,
      idempotency_key: `DIAGNOSTIC_EMPTY_PREFIX_${packet.case_key}`,
      ...(selection.binding.persistent_source_evidence
        ? { persistent_source_evidence: selection.binding.persistent_source_evidence } : {}) };
    let request;
    let simulated = 0;
    const provider = createModelProvider({ provider: 'OFFLINE_DIAGNOSTIC_STUB', model: 'NO_MODEL',
      complete: async current => {
        assert.equal(current.purpose, 'source-unit-extraction');
        if (current.sequence_index === index) { request = current; throw new Error('CAPTURE_ONLY'); }
        assert(current.sequence_index < index);
        simulated++;
        return { candidates: [], unresolved_references: [],
          proposed_coverage: { state: 'COMPLETE', concept_ids: [] } };
      } });
    const engine = createPhase1AAnalysis({ sourceCore: loaded.sourceCore, provider, extractionProfile: profile });
    const started = await engine.startStorylineAnalysis(input);
    await engine.resumeStorylineAnalysis(started.analysis_run_id);
    assert(request, 'REQUEST_NOT_CAPTURED');
    assert.equal(simulated, index);
    assert.equal(request.source_unit.source_unit_id, packet.current_source_unit_id);
    const delivered = request.section_context.prior_source_evidence?.sources || [];
    for (const row of delivered) {
      const unit = bundle.source_units.find(unit => unit.source_unit_id === row.evidence.source_unit_id);
      assert(unit);
      assert.equal(row.evidence.quotation, unit.text);
      assert(bundle.ordered_section.source_unit_ids.indexOf(unit.source_unit_id) < index);
    }
    let encoded;
    const renderer = createCodexCliModelProvider({ ...baseline.settings, binaryPath: baseline.binary,
      transport: async invocation => { encoded = invocation.stdin; throw new Error('RENDER_ONLY'); } });
    await assert.rejects(renderer.complete(request), /RENDER_ONLY/);
    const caseDirectory = path.join(destination, packet.case_key);
    fs.mkdirSync(caseDirectory, { mode: 0o700 });
    saveExclusive(path.join(caseDirectory, 'request.json'), request);
    saveExclusive(path.join(caseDirectory, 'input.json'), input);
    saveExclusive(path.join(caseDirectory, 'source-review-input.json'), {
      source_bundle_id: bundle.bundle_id, canonical_sha256: packet.canonical_sha256,
      current: bundle.source_units.find(unit => unit.source_unit_id === packet.current_source_unit_id),
      delivered });
    saveExclusive(path.join(caseDirectory, 'encoded-request-check.json'), {
      stdin_sha256: sha(encoded), stdin_bytes: Buffer.byteLength(encoded),
      request_identity: renderer.describeRequestIdentity(request) });
    results.push({ case_key: packet.case_key, packet_id: packet.packet_id,
      source_bundle_id: bundle.bundle_id, current_source_index: index,
      role_selection: selection.binding, simulated_empty_prefix_units: simulated,
      delivered_role_source_indices: delivered.map(row => bundle.ordered_section.source_unit_ids.indexOf(row.evidence.source_unit_id)),
      manually_prepared_context_delivered: packet.earlier_source_unit_ids.map(id => ({ source_unit_id: id,
        present_in_role_context: delivered.some(row => row.evidence.source_unit_id === id) })),
      request_sha256: sha(fs.readFileSync(path.join(caseDirectory, 'request.json'))),
      encoded_request_sha256: sha(encoded), encoded_request_bytes: Buffer.byteLength(encoded) });
  }
  assert.equal(sha(fs.readFileSync(sourceFile)), sha(sourceBytes));
  saveExclusive(path.join(destination, 'receipt.json'), {
    schema: 'proposal-origin-ordinary-request-preparation/1', source_packets_sha256: sha(sourceBytes),
    state: 'PREPARED_NOT_DISPATCHED', selection_version: selectionVersion,
    ...(profileVersion === '2.10.0' ? { extraction_profile_version: profileVersion,
      ordinary_job_compatibility: 'NOT_ENABLED', role_selection_basis_profile: '2.9.0' } : {}),
    ...(promptVersion === '1.4.0' ? { extraction_prompt_version: promptVersion,
      ordinary_job_compatibility: 'NOT_ENABLED', role_selection_basis_prompt: '1.3.0' } : {}),
    prefix: 'SYNTHETIC_EMPTY_PREFIX_LOWER_BOUND',
    evaluator_answers_read: false, simulated_history_persisted: false,
    provider_calls: 0, selected_records: 0, publication: false, results });
  console.log(JSON.stringify({ destination, requests: results.length, provider_calls: 0,
    cases: results.map(row => ({ case_key: row.case_key, bytes: row.encoded_request_bytes,
      role_sources: row.delivered_role_source_indices,
      missing_manual_context: row.manually_prepared_context_delivered.filter(item => !item.present_in_role_context).length })) }));
}
if (require.main === module) main().catch(error => { console.error(error.stack); process.exitCode = 1; });
