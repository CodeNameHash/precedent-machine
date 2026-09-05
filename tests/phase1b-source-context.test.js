const test = require('node:test');
const assert = require('node:assert/strict');

const { createVerifiedSourceContextReader } = require('../lib/storylines/phase1b-source-context');
const { sha256 } = require('../lib/storylines/utf8-coordinates');
const { contentId } = require('../lib/storylines/phase0-analysis');

function fixture() {
  const prefix = Buffer.from('Header\n', 'utf8');
  const unitText = 'The Board approved the transaction with café terms.';
  const unitBytes = Buffer.from(unitText, 'utf8');
  const splitPrefix = '\n45\nTable of Contents\nby Pfizer';
  const splitBytes = Buffer.from(splitPrefix, 'utf8');
  const tail = Buffer.concat([splitBytes, Buffer.from('a'.repeat(8191 - splitBytes.length), 'utf8'), Buffer.from('😀\n', 'utf8')]);
  const canonicalBytes = Buffer.concat([prefix, unitBytes, tail]);
  const start = prefix.length;
  const end = start + unitBytes.length;
  const document = {
    document_id: 'doc-1', admitted_source_id: 'doc-1', retrieved_at: '2026-09-05T14:00:00.000Z',
    requested_sec_url: 'https://example.test/requested', validated_final_url: 'https://example.test/final',
    raw_sha256: 'raw-hash', canonical_sha256: sha256(canonicalBytes),
    shared_component_version: 'component-1', component_code_digest: 'code-hash',
    canonicalisation_profile_version: 'canon-1',
    canonical_byte_derivation: { profile_version: 'profile-1', profile_digest: 'profile-hash', profile_config_digest: 'config-hash', canonical_byte_length: canonicalBytes.length },
    source_map: { digest: 'map-hash', compressed_sha256: 'compressed-map-hash', encoding: 'gzip', compressed_base64: 'encoded-map' }
  };
  const snapshot = {
    analysis_snapshot_id: 'analysis-1', transaction_id: 'txn-1', documents: [document],
    source_units: [{ source_unit_id: 'unit-1', document_id: 'doc-1', start_byte: start, end_byte: end, text: unitText, text_sha256: sha256(unitBytes) }],
    candidates: [{ document_id: 'doc-1', source_unit_id: 'unit-1', evidence: (() => { const e = { verification_state: 'EXACT_UNIQUE_MATCH', document_id: 'doc-1', source_unit_id: 'unit-1', start_byte: start, end_byte: end, quotation: unitText, quotation_sha256: sha256(unitBytes) }; return { evidence_span_id: contentId('evidence-span', e), ...e }; })() }]
  };
  return { snapshot, document, canonicalBytes };
}

function readerWith(snapshot, document, canonicalBytes, transactionId = 'txn-1') {
  let loads = 0;
  const reader = createVerifiedSourceContextReader({ snapshot, loadSource: async () => { loads += 1; return { transactionId, document: structuredClone(document), canonicalBytes }; } });
  return { reader, loads: () => loads };
}

test('verified context preserves exact text and the sentence after the table marker', async () => {
  const { snapshot, document, canonicalBytes } = fixture();
  const result = await createVerifiedSourceContextReader({ snapshot, loadSource: async () => ({ transactionId: 'txn-1', document, canonicalBytes }) })();
  assert.equal(result.verification_state, 'MATCHES_SAVED_SOURCE');
  assert.match(result.passages[0].text, /café terms\.\n45\nTable of Contents\nby Pfizer/);
  assert.equal(result.passages[0].saved_passage_end_byte, snapshot.source_units[0].end_byte);
  const passage = result.passages[0];
  assert.equal(passage.text.includes('\ufffd'), false);
  assert.deepEqual(Buffer.from(passage.text, 'utf8'), canonicalBytes.subarray(passage.start_byte, passage.end_byte));
});

test('saved snapshot reads deeply equal and successful loads are cached with defensive clones', async () => {
  const { snapshot, document, canonicalBytes } = fixture();
  const { reader, loads } = readerWith(snapshot, document, canonicalBytes);
  const before = structuredClone(snapshot);
  const first = await reader();
  const second = await reader();
  assert.deepEqual(second, first);
  assert.equal(loads(), 1);
  assert.deepEqual(snapshot, before);
  first.passages[0].text = 'mutated';
  assert.notEqual((await reader()).passages[0].text, 'mutated');
});

test('a later capture with a new document ID verifies against the saved source identity', async () => {
  const { snapshot, document, canonicalBytes } = fixture();
  const before = structuredClone(snapshot);
  const captured = { ...document, document_id: 'doc-2', admitted_source_id: 'doc-2', retrieved_at: '2026-09-06T14:00:00.000Z' };
  const { reader } = readerWith(snapshot, captured, canonicalBytes);
  const result = await reader();
  assert.equal(result.document_id, 'doc-1');
  assert.equal(result.verification_document_id, 'doc-2');
  assert.equal(result.verification_retrieved_at, '2026-09-06T14:00:00.000Z');
  assert.deepEqual(snapshot, before);
});

test('duplicate saved URL matches are rejected', async () => {
  const { snapshot, document, canonicalBytes } = fixture();
  snapshot.documents.push({ ...document, document_id: 'doc-duplicate', admitted_source_id: 'doc-duplicate' });
  const { reader } = readerWith(snapshot, document, canonicalBytes);
  await assert.rejects(reader(), /SOURCE_CONTEXT_IDENTITY_MISMATCH/);
});

test('rejects provenance, bytes, unit, and evidence changes, then permits retry after failure', async () => {
  const cases = [
    ['raw hash', 'document', d => { d.raw_sha256 = 'changed'; }, 'SOURCE_CONTEXT_PROVENANCE_MISMATCH'],
    ['canonical hash', 'document', d => { d.canonical_sha256 = 'changed'; }, 'SOURCE_CONTEXT_PROVENANCE_MISMATCH'],
    ['canonical bytes', 'bytes', (_, b) => { b[0] ^= 1; }, 'SOURCE_CONTEXT_BYTES_MISMATCH'],
    ['profile version', 'document', d => { d.canonicalisation_profile_version = 'changed'; }, 'SOURCE_CONTEXT_PROVENANCE_MISMATCH'],
    ['source map digest', 'document', d => { d.source_map.digest = 'changed'; }, 'SOURCE_CONTEXT_BYTES_MISMATCH'],
    ['source map encoding', 'document', d => { d.source_map.encoding = 'changed'; }, 'SOURCE_CONTEXT_BYTES_MISMATCH'],
    ['source map compressed base64', 'document', d => { d.source_map.compressed_base64 = 'changed'; }, 'SOURCE_CONTEXT_BYTES_MISMATCH'],
    ['unit coordinates', 'snapshot', s => { s.source_units[0].end_byte += 1; }, 'SOURCE_CONTEXT_UNIT_MISMATCH'],
    ['unit text', 'snapshot', s => { s.source_units[0].text = 'changed'; }, 'SOURCE_CONTEXT_UNIT_MISMATCH'],
    ['unit hash', 'snapshot', s => { s.source_units[0].text_sha256 = 'changed'; }, 'SOURCE_CONTEXT_UNIT_MISMATCH'],
    ['evidence range', 'snapshot', s => { s.candidates[0].evidence.end_byte -= 1; }, 'SOURCE_CONTEXT_EVIDENCE_MISMATCH'],
    ['evidence quotation', 'snapshot', s => { s.candidates[0].evidence.quotation = 'changed'; }, 'SOURCE_CONTEXT_EVIDENCE_MISMATCH'],
    ['evidence hash', 'snapshot', s => { s.candidates[0].evidence.quotation_sha256 = 'changed'; }, 'SOURCE_CONTEXT_EVIDENCE_MISMATCH'],
    ['evidence span ID', 'snapshot', s => { s.candidates[0].evidence.evidence_span_id = 'changed'; }, 'SOURCE_CONTEXT_EVIDENCE_MISMATCH'],
    ['transaction id', 'transaction', (_, b) => { b.transactionId = 'changed'; }, 'SOURCE_CONTEXT_IDENTITY_MISMATCH'],
    ['document id', 'document', d => { d.document_id = 'changed'; }, 'SOURCE_CONTEXT_IDENTITY_MISMATCH'],
    ['profile digest', 'document', d => { d.canonical_byte_derivation.profile_digest = 'changed'; }, 'SOURCE_CONTEXT_PROFILE_MISMATCH']
  ];
  for (const [name, target, mutate, error] of cases) {
    const { snapshot, document, canonicalBytes } = fixture();
    const badSnapshot = structuredClone(snapshot);
    const badDocument = structuredClone(document);
    const badBytes = Buffer.from(canonicalBytes);
    if (target === 'bytes') mutate(badSnapshot, badBytes);
    else if (target === 'transaction') mutate(badSnapshot, badBytes);
    else if (target === 'document') mutate(badDocument, badBytes);
    else mutate(badSnapshot, badBytes);
    const { reader } = readerWith(badSnapshot, badDocument, badBytes, target === 'transaction' ? 'changed' : 'txn-1');
    await assert.rejects(reader(), new RegExp(error), name);
  }
  const { snapshot, document, canonicalBytes } = fixture();
  let fail = true;
  const reader = createVerifiedSourceContextReader({ snapshot, loadSource: async () => { if (fail) { fail = false; throw new Error('temporary'); } return { transactionId: 'txn-1', document, canonicalBytes }; } });
  const before = structuredClone(snapshot);
  await assert.rejects(reader, /temporary/);
  assert.deepEqual(snapshot, before);
  assert.equal((await reader()).verification_state, 'MATCHES_SAVED_SOURCE');
});
