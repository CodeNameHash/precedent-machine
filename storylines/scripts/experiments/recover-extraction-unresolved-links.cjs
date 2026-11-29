'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { getProcessProfileDefinition } = require('../../lib/storylines/process-profile-runtime');
const { parseCodexJsonLines } = require('../../lib/storylines/codex-cli-model-provider');
const { validateResult, requestFor } = require('./run-metsera-full-background.cjs');
const { saveExclusive } = require('./run-metsera-output-pilot.cjs');
const sha = value => createHash('sha256').update(value).digest('hex');

function deferReferences({ output, definitions, changes }) {
  assert(Array.isArray(changes) && changes.length, 'LINK_RECOVERY_CHANGES_REQUIRED');
  const next = structuredClone(output);
  for (const change of changes) {
    assert.deepEqual(Object.keys(change).sort(), ['candidate_ref', 'field', 'structural_group_id', 'target_candidate_ref']);
    const group = next.group_outputs.find(row => row.structural_group_id === change.structural_group_id)?.output;
    const candidate = group?.candidates.find(row => row.candidate_ref === change.candidate_ref);
    const target = group?.candidates.find(row => row.candidate_ref === change.target_candidate_ref);
    assert(candidate && target, 'LINK_RECOVERY_TARGET_MISSING');
    const field = definitions[candidate.concept_id]?.value_schema[change.field];
    const scalar = field?.type === 'reference' && field.nullable === true;
    assert(field?.type === 'reference_array' || scalar, 'LINK_RECOVERY_OPTIONAL_REFERENCE_REQUIRED');
    const refs = scalar ? [candidate.value[change.field]] : candidate.value[change.field];
    assert(Array.isArray(refs) && refs.every(row => row && typeof row === 'object'), 'LINK_RECOVERY_ARRAY_REQUIRED');
    const matches = refs.filter(row => row.kind === 'GROUP_CANDIDATE' && row.candidate_ref === target.candidate_ref);
    assert.equal(matches.length, 1, 'LINK_RECOVERY_EXACT_REFERENCE_REQUIRED');
    assert.equal(matches[0].concept_id, target.concept_id, 'LINK_RECOVERY_CONCEPT_MISMATCH');
    const allowed = field.reference_concepts || [field.reference_concept];
    assert(!allowed.includes(target.concept_id), 'LINK_RECOVERY_VALID_REFERENCE_REFUSED');
    assert.equal(candidate.source_unit_id, target.source_unit_id, 'LINK_RECOVERY_DIFFERENT_SOURCE_REFUSED');
    candidate.value[change.field] = scalar ? null : refs.filter(row => row !== matches[0]);
    group.unresolved_references.push({ source_unit_id: candidate.source_unit_id,
      reference_text: `Unresolved ${change.field} link to ${target.concept_id}: ${target.quotation}`,
      quotation: target.quotation, candidate_ref: candidate.candidate_ref });
  }
  return next;
}

function prepare({ directory, role, changes, expectedOriginalSha256 }) {
  const file = suffix => path.join(directory, role + suffix);
  const inputBytes = fs.readFileSync(path.join(directory, 'inputs.json'));
  const input = JSON.parse(inputBytes), request = JSON.parse(fs.readFileSync(file('.request.json')));
  const reservation = JSON.parse(fs.readFileSync(file('.reservation.json')));
  assert.equal(sha(inputBytes), reservation.source_inputs_sha256);
  assert.equal(sha(fs.readFileSync(file('.request.json'))), reservation.request_sha256);
  assert.deepEqual(request, requestFor(input, role));
  const final = fs.readFileSync(file('.final.txt'), 'utf8');
  assert.equal(sha(final), expectedOriginalSha256, 'LINK_RECOVERY_ORIGINAL_CHANGED');
  const transport = JSON.parse(fs.readFileSync(file('.transport.json')));
  assert.equal(transport.exitCode, 0);
  const original = parseCodexJsonLines(transport.stdout, { nativeFinalState: 'PRESENT', nativeFinalResponse: final, nativeFinalRequired: true });
  assert.throws(() => validateResult(input, role, original.output, request), /STRUCTURAL_GROUP_REFERENCE_WRONG_CONCEPT/);
  const parsed = { ...original, output: deferReferences({ output: original.output,
    definitions: getProcessProfileDefinition(input.extraction_profile).concepts, changes }) };
  const result = { ...parsed, ...validateResult(input, role, parsed.output, request), elapsed_ms: transport.elapsed_ms };
  const receipt = { schema: 'extraction-unresolved-link-recovery/1', role, original_sha256: expectedOriginalSha256,
    original_request_sha256: reservation.request_sha256, changes,
    repaired_sha256: sha(JSON.stringify(parsed.output)), result_sha256: sha(JSON.stringify(result)),
    reference_links_changed: true, unresolved_links_preserved: true, non_reference_fact_values_changed: false,
    source_bytes_changed: false, provider_calls: 0, fact_acceptance: false, human_review: 'NOT_REVIEWED' };
  return { receipt, parsed, result };
}

function recover(options) {
  const prepared = prepare(options);
  const values = { '.link-recovered-parsed.json': prepared.parsed, '.result.json': prepared.result,
    '.link-recovery.json': prepared.receipt };
  for (const suffix of Object.keys(values)) assert(!fs.existsSync(path.join(options.directory, options.role + suffix)));
  for (const [suffix, value] of Object.entries(values)) saveExclusive(path.join(options.directory, options.role + suffix), value);
  return prepared.receipt;
}

function verifyRecovery({ directory, role }) {
  const receipt = JSON.parse(fs.readFileSync(path.join(directory, role + '.link-recovery.json')));
  const prepared = prepare({ directory, role, changes: receipt.changes, expectedOriginalSha256: receipt.original_sha256 });
  assert.deepEqual(receipt, prepared.receipt);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, role + '.link-recovered-parsed.json'))), prepared.parsed);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, role + '.result.json'))), prepared.result);
  return prepared;
}
module.exports = { deferReferences, recover, verifyRecovery };
if (require.main === module) console.log(JSON.stringify(recover(JSON.parse(fs.readFileSync(process.argv[2])))));
