'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { parseCodexJsonLines } = require('../../lib/storylines/codex-cli-model-provider');
const { validateResult, requestFor } = require('./run-metsera-full-background.cjs');
const { saveExclusive } = require('./run-metsera-output-pilot.cjs');
const sha = value => createHash('sha256').update(value).digest('hex');

function extendQuotations({ output, request, changes }) {
  assert(Array.isArray(changes) && changes.length, 'QUOTE_RECOVERY_CHANGES_REQUIRED');
  const next = structuredClone(output);
  const seen = new Set();
  for (const change of changes) {
    if (change.kind === 'UNRESOLVED_REFERENCE_CONTEXT') {
      assert.deepEqual(Object.keys(change).sort(), ['candidate_ref','from','kind','reference_text','source_unit_id','structural_group_id','to']);
      const key=JSON.stringify(change);
      assert(!seen.has(key),'QUOTE_RECOVERY_DUPLICATE');seen.add(key);
      const group=next.group_outputs.find(row=>row.structural_group_id===change.structural_group_id);
      const source=request.groups.find(row=>row.structural_group.structural_group_id===change.structural_group_id);
      const unit=source?.source_units.find(row=>row.source_unit_id===change.source_unit_id);
      assert(group&&unit,'QUOTE_RECOVERY_SOURCE_MISSING');
      assert.equal(change.to,unit.text,'QUOTE_RECOVERY_FULL_UNRESOLVED_CONTEXT_REQUIRED');
      assert(typeof change.from==='string'&&change.from&&unit.text.split(change.from).length>2,
        'QUOTE_RECOVERY_ORIGINAL_NOT_AMBIGUOUS');
      const rows=group.output.unresolved_references.filter(row=>row.source_unit_id===unit.source_unit_id
        &&row.candidate_ref===change.candidate_ref&&row.reference_text===change.reference_text&&row.quotation===change.from);
      assert.equal(rows.length,1,'QUOTE_RECOVERY_EXACT_UNRESOLVED_REFERENCE_REQUIRED');
      const candidate=group.output.candidates.find(row=>row.candidate_ref===change.candidate_ref);
      assert(candidate&&candidate.source_unit_id===unit.source_unit_id&&unit.text.includes(candidate.quotation),
        'QUOTE_RECOVERY_EXISTING_UNRESOLVED_CONTEXT_REQUIRED');
      rows[0].quotation=change.to;
      continue;
    }
    assert.deepEqual(Object.keys(change).sort(), ['from', 'source_unit_id', 'structural_group_id', 'to']);
    const key = JSON.stringify([change.structural_group_id, change.source_unit_id, change.from]);
    assert(!seen.has(key), 'QUOTE_RECOVERY_DUPLICATE'); seen.add(key);
    const group = next.group_outputs.find(row => row.structural_group_id === change.structural_group_id);
    const source = request.groups.find(row => row.structural_group.structural_group_id === change.structural_group_id);
    const unit = source?.source_units.find(row => row.source_unit_id === change.source_unit_id);
    assert(group && unit, 'QUOTE_RECOVERY_SOURCE_MISSING');
    assert(typeof change.from === 'string' && change.from && typeof change.to === 'string'
      && change.to.length > change.from.length, 'QUOTE_RECOVERY_EXTENSION_REQUIRED');
    const sharedAttendanceSubject = !unit.text.includes(change.from) && change.from.startsWith('representatives of ')
      && (change.to.includes(` and ${change.from.slice('representatives of '.length)} in attendance.`)
        || (change.to.includes('attended by ') && change.to.endsWith(` and ${change.from.slice('representatives of '.length)}.`)))
      && change.to.includes('representatives of ');
    if (!sharedAttendanceSubject) {
      assert(change.to.includes(change.from), 'QUOTE_RECOVERY_EXTENSION_REQUIRED');
      assert.equal(change.to.split(change.from).length, 2, 'QUOTE_RECOVERY_EXTENSION_STILL_AMBIGUOUS');
      assert(unit.text.split(change.from).length > 2, 'QUOTE_RECOVERY_ORIGINAL_NOT_AMBIGUOUS');
    }
    assert.equal(unit.text.split(change.to).length, 2, 'QUOTE_RECOVERY_NEW_QUOTE_NOT_UNIQUE');
    const targets = group.output.candidates.filter(candidate => candidate.source_unit_id === unit.source_unit_id
      && candidate.quotation === change.from);
    assert(targets.length, 'QUOTE_RECOVERY_CANDIDATE_REQUIRED');
    for (const candidate of targets) {
      const ref = candidate.value.meeting_reference;
      assert(candidate.concept_id === 'meeting.attendance' && ref?.kind === 'GROUP_CANDIDATE',
        'QUOTE_RECOVERY_EXISTING_MEETING_LINK_REQUIRED');
      if (sharedAttendanceSubject) assert.equal(candidate.value.attendee_name, change.from,
        'QUOTE_RECOVERY_ATTENDANCE_NAME_MISMATCH');
      const meeting = group.output.candidates.find(row => row.candidate_ref === ref.candidate_ref);
      assert(meeting?.concept_id === 'meeting.occurrence' && meeting.source_unit_id === unit.source_unit_id
        && unit.text.split(meeting.quotation).length === 2
        && (change.to.includes(meeting.quotation) || meeting.quotation.includes(change.to)),
      'QUOTE_RECOVERY_WRONG_MEETING_CONTEXT');
      const links = candidate.field_evidence.meeting_reference.flatMap(id => group.output.evidence_definitions[id]?.citations || []);
      assert(links.some(row => row.source_unit_id === unit.source_unit_id && row.quotation === meeting.quotation),
        'QUOTE_RECOVERY_EXISTING_CONTEXT_REQUIRED');
    }
    const priorSupports = Object.values(group.output.evidence_definitions).flatMap(row => row.citations || []);
    assert(priorSupports.some(row => row.source_unit_id === unit.source_unit_id && row.quotation.includes(change.to)),
      'QUOTE_RECOVERY_NOT_ALREADY_SUPPORTED');
    const changedSupports = new Set(Object.entries(group.output.evidence_definitions)
      .filter(([, support]) => (support.citations || []).some(citation => citation.source_unit_id === unit.source_unit_id
        && citation.quotation === change.from)).map(([id]) => id));
    for (const candidate of group.output.candidates) {
      const usesChangedSupport = Object.values(candidate.field_evidence || {}).flat().some(id => changedSupports.has(id));
      assert(!usesChangedSupport || targets.includes(candidate), 'QUOTE_RECOVERY_SHARED_SUPPORT_OUTSIDE_TARGET');
    }
    let replaced = 0;
    for (const candidate of group.output.candidates) {
      if (candidate.source_unit_id === unit.source_unit_id && candidate.quotation === change.from) {
        candidate.quotation = change.to; replaced++;
      }
    }
    for (const support of Object.values(group.output.evidence_definitions)) for (const citation of support.citations || []) {
      if (citation.source_unit_id === unit.source_unit_id && citation.quotation === change.from) {
        citation.quotation = change.to; replaced++;
      }
    }
    assert(replaced, 'QUOTE_RECOVERY_NO_MATCH');
  }
  return next;
}

function prepare({ directory, role, changes, expectedOriginalSha256 }) {
  const file = suffix => path.join(directory, role + suffix);
  const input = JSON.parse(fs.readFileSync(path.join(directory, 'inputs.json')));
  const request = JSON.parse(fs.readFileSync(file('.request.json')));
  const reservation = JSON.parse(fs.readFileSync(file('.reservation.json')));
  assert.equal(sha(fs.readFileSync(path.join(directory, 'inputs.json'))), reservation.source_inputs_sha256);
  assert.equal(sha(fs.readFileSync(file('.request.json'))), reservation.request_sha256);
  assert.deepEqual(request, requestFor(input, role));
  const final = fs.readFileSync(file('.final.txt'), 'utf8');
  assert.equal(sha(final), expectedOriginalSha256, 'QUOTE_RECOVERY_ORIGINAL_CHANGED');
  const transport = JSON.parse(fs.readFileSync(file('.transport.json')));
  assert.equal(transport.exitCode, 0);
  const original = parseCodexJsonLines(transport.stdout, { nativeFinalState: 'PRESENT', nativeFinalResponse: final, nativeFinalRequired: true });
  assert.throws(() => validateResult(input, role, original.output, request),
    /STRUCTURAL_GROUP_(?:PRIMARY_EVIDENCE|UNRESOLVED_REFERENCE)_INVALID/);
  const parsed = { ...original, output: extendQuotations({ output: original.output, request, changes }) };
  const checked = validateResult(input, role, parsed.output, request);
  const result = { ...parsed, ...checked, elapsed_ms: transport.elapsed_ms };
  const receipt = { schema: 'extraction-quotation-disambiguation/1', role, original_sha256: expectedOriginalSha256,
    original_request_sha256: reservation.request_sha256, changes,
    repaired_sha256: sha(JSON.stringify(parsed.output)), result_sha256: sha(JSON.stringify(result)),
    fact_values_changed: false, source_bytes_changed: false, provider_calls: 0, fact_acceptance: false };
  return { receipt, parsed, result };
}

function recover(options) {
  const prepared = prepare(options);
  for (const [suffix, value] of Object.entries({ '.quotation-recovered-parsed.json': prepared.parsed,
    '.result.json': prepared.result, '.quotation-recovery.json': prepared.receipt })) {
    assert(!fs.existsSync(path.join(options.directory, options.role + suffix)), 'QUOTE_RECOVERY_OUTPUT_EXISTS');
    saveExclusive(path.join(options.directory, options.role + suffix), value);
  }
  return prepared.receipt;
}

function verifyRecovery({ directory, role }) {
  const receipt = JSON.parse(fs.readFileSync(path.join(directory, role + '.quotation-recovery.json')));
  const prepared = prepare({ directory, role, changes: receipt.changes, expectedOriginalSha256: receipt.original_sha256 });
  assert.deepEqual(receipt, prepared.receipt, 'QUOTE_RECOVERY_RECEIPT_CHANGED');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, role + '.quotation-recovered-parsed.json'))), prepared.parsed);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory, role + '.result.json'))), prepared.result);
  return prepared;
}
module.exports = { extendQuotations, recover, verifyRecovery };
if (require.main === module) console.log(JSON.stringify(recover(JSON.parse(fs.readFileSync(process.argv[2])))));
