const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { createStructuralGroupId } = require('../lib/storylines/background-section-source');
const { PHASE2_PROCESS_PROFILE } = require('../lib/storylines/phase2-process-profile');
const { STRUCTURAL_RANGE_COLLECTION_VERSION_V2 }
  = require('../lib/storylines/process-structural-range-profiles');
const developmentExcerpts = require('./fixtures/metsera-phase1c-process-excerpts.json');

const {
  CANDIDATE_SOURCE_AUDIT_PROFILE,
  PHASE2_STRUCTURAL_GROUP_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE,
  LEGACY_SOURCE_AUDIT_ISSUE_PROJECTION_VERSION,
  SOURCE_AUDIT_ISSUE_PROJECTION_VERSION,
  planCandidateSourceAuditBatches,
  buildCandidateSourceAuditBundle,
  projectCandidateSourceAuditIssues
} = require('../lib/storylines/phase1c-candidate-source-audit');

function sha256(text) {
  return crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

function identifiedSnapshot(body) {
  return { analysis_snapshot_id: contentId('analysis-snapshot', body), ...body };
}

function remintSnapshot(snapshot) {
  delete snapshot.analysis_snapshot_id;
  snapshot.analysis_snapshot_id = contentId('analysis-snapshot', snapshot);
}

function remintCandidate(candidate) {
  candidate.candidate_id = contentId('candidate', {
    concept_id: candidate.concept_id, value: candidate.value, document_id: candidate.document_id,
    source_unit_id: candidate.source_unit_id, evidence: candidate.evidence,
    producer_model_run_id: candidate.producer_model_run_id,
    extraction_profile_id: candidate.extraction_profile_id,
    extraction_profile_version: candidate.extraction_profile_version,
    field_evidence: candidate.field_evidence
  });
}

function remintManifest(snapshot) {
  const body = Object.fromEntries(Object.entries(snapshot.section_manifest)
    .filter(([key]) => key !== 'section_manifest_id'));
  snapshot.section_manifest.section_manifest_id = contentId('ordered-section-manifest', body);
  remintSnapshot(snapshot);
}

function remintStructuralGroups(snapshot) {
  const replacements = new Map();
  snapshot.section_manifest.structural_groups.forEach(group => {
    const oldId = group.structural_group_id;
    const body = Object.fromEntries(Object.entries(group)
      .filter(([key]) => key !== 'structural_group_id'));
    group.structural_group_id = createStructuralGroupId(body);
    replacements.set(oldId, group.structural_group_id);
  });
  snapshot.section_manifest.unit_provenance.forEach(row => {
    row.structural_group_ref.structural_group_id = replacements
      .get(row.structural_group_ref.structural_group_id);
  });
}

const SOURCE_TEXT = {
  79: 'On September 20, 2025, representatives of Metsera had various conversations with representatives of Party 1 in which (i) the representatives of Party 1 stated that they would only be willing to transact at a value of approximately $87.00 per share of Metsera common stock, being approximately $4.00 per share of Metsera common stock lower than the September 11 Party 1 Proposal, (ii) the representatives of Metsera informed the representatives of Party 1 that the upfront cash consideration would need to be at least $50.00 per share in order to be considered for a potential strategic transaction and (iii) following further discussions, the representatives of Party 1 stated that Party 1 would be willing to pay $50.00 of the $87.00 per share of Metsera common stock in cash immediately following signing.',
  80: 'On September 20, 2025, the Board held a meeting at which members of Metsera management and representatives of Paul, Weiss were present. At the meeting, members of Metsera management and Board and representatives of Paul, Weiss provided updates on discussions with Party 1, including that Party 1 (i) was willing to agree to the alternative transaction structure proposed by Metsera, albeit at a lower price than the September 11 Party 1 Proposal, (ii) was willing to agree to pay $50.00 per share in cash in upfront cash consideration, (iii) understood Metsera’s desire to announce a transaction on September 22, 2025 and was working toward that deadline, but was not certain that it could finalize the various aspects of the transaction by that time, and (iv) had not made a concrete proposal since the September 11 Party 1 Proposal. Members of Metsera management and Board and representatives of Paul, Weiss also provided updates on discussions with Pfizer, including that the majority of open items had been resolved and that Metsera expected to be able to announce a transaction with Pfizer on September 22, 2025. Following discussion, the Board determined to (i) send a detailed term sheet to representatives of Party 1 describing the terms on which Metsera was willing to enter into a transaction with Party 1 and (ii) continue to finalize the terms of a transaction with Pfizer.',
  81: 'Later on September 20, 2025, representatives of Paul, Weiss sent to representatives of Party 1’s legal counsel the detailed term sheet as directed by the Board that specified that, among other things: (i) immediately following the signing of definitive agreements, Party 1 would pay Metsera $50.00 in cash per share of Metsera common stock and certain other amounts, (ii) promptly following the signing of definitive agreements, without the need to obtain regulatory clearance, Metsera would pay a dividend of $50.00 in cash per share of Metsera common stock, (iii) at the closing of the transaction, following receipt of regulatory clearance and Metsera stockholder approval, Party 1 would issue, in respect of each share of Metsera common stock, one non-tradeable CVR representing the right to receive up to $37.00 in cash upon the achievement of certain clinical development and commercial milestones, (iv) if the proposed transaction were not consummated, Party 1 would hold an economic interest in Metsera equivalent to 50% of the share capital of Metsera immediately following the signing of the definitive agreements, (v) Party 1 would fund Metsera during the signing to closing period on customary terms; (vi) a regulatory reverse termination fee would not be payable in any circumstance; (vii) Party 1 would provide market-standard commitment as to the efforts to be expended to cause the payments under the CVR to become payable and (viii) Metsera would pay a termination fee of 3.25% of the aggregate amount payable to Metsera in respect of the $50.00 per share described in clause (i) above in customary situations, including if Metsera changes its recommendation to be adverse to a transaction with Party 1 (the “September 20 Party 1 Term Sheet”).',
  82: 'Also on September 20, 2025 and on September 21, 2025, representatives of Metsera and Party 1 and their respective advisors had various discussions regarding, and ultimately agreed on, the CVR milestones as follows: (i) $7.50 upon FDA approval of MET-097i for chronic weight management by September 30, 2029; (ii) $7.50 upon FDA approval of the monthly dosed MET-097i for chronic weight management by December 31, 2029; (iii) $11.00 upon FDA approval of the monthly dosed co-formulated combination MET-097i and MET-233i for chronic weight management by March 31, 2032; and (iv) $11.00 on the earlier of (a) FDA approval of an oral product candidate for chronic weight management or (b) $2.0 billion in four consecutive quarters of net sales of products that include any product candidates, in each case, by December 31, 2031 (the September 20 Party 1 Term Sheet as adjusted by these discussions, the “September 20 Party 1 Proposal”). As part of those discussions, the representatives of Party 1 and its advisors explained that Party 1 was constrained on the value it could offer.',
  87: 'Thereafter, the Board discussed the two proposals, noting that while the September 20 Party 1 Proposal had a higher cash and nominal value than the Pfizer proposal, a transaction with Party 1 presented a variety of risks. In particular, the Board noted that, due to the previously discussed potential regulatory risks, closing could be delayed by up to 24 months (being the outside date that the parties had been discussing if the closing occurred at all meaning that, among others things, (i) the CVR might only be paid after an extended period of time, if it all, (ii) there could be an extended signing to closing period that could have a significant negative impact on Metsera, including, among other things, its ability to attract and retain employees, continue the clinical development of its product candidates, obtain funding (noting that there remained significant misalignment on the terms of the funding arrangements that would be in place with Party 1) and lead to a significant portion of its stockholder base being replaced with short-term holders and (iii) Metsera may ultimately not be acquired by Party 1 and, in that situation, it may be more difficult or impossible to complete a later strategic transaction on favorable terms or at all, due to factors such as, among others, a future downturn in the market for product candidates in the indications targeted by Metsera’s product candidates, changes in the competitive landscape, for such products or changes due to data relating to Metsera’s product candidates. Further, the Board noted that there were risks with the structure of the Party 1 transaction including, among other things: (a) the risk that the payment of the initial cash consideration by Party 1 to Metsera and the subsequent payment of the dividend in respect of shares of Metsera common stock may not occur, (b) that the structure of the transaction could lead to changes in trading of Metsera common stock and its stockholder base following the payment of the proposed dividend that would be significantly greater than in a more customary transaction structure — and that such changes could reduce the likelihood of holders of Metsera common stock approving the transaction, in which case the CVRs would not be paid to holders of Metsera common stock and Party 1 would continue to own a significant portion of the share capital of Metsera.'
};

const SOURCE_BOUNDS = {
  79: [180570, 181377],
  80: [181378, 182765],
  81: [182787, 184553],
  82: [184554, 185636],
  87: [188223, 190606]
};

function snapshotFixture() {
  const units = Object.entries(SOURCE_TEXT).map(([number, text]) => {
    const [startByte, endByte] = SOURCE_BOUNDS[number];
    assert.equal(Buffer.byteLength(text, 'utf8'), endByte - startByte);
    const row = {
      sequence_index: Number(number) - 1,
      source_unit_id: `source-unit:${number}`,
      document_id: 'document:metsera',
      start_byte: startByte,
      end_byte: endByte,
      text,
      text_sha256: sha256(text)
    };
    return row;
  });
  const candidate = (id, conceptId, unit, value, quotation = SOURCE_TEXT[unit]) => {
    const source = units.find(row => row.source_unit_id === `source-unit:${unit}`);
    const relativeStart = Buffer.from(source.text, 'utf8').indexOf(Buffer.from(quotation, 'utf8'));
    const evidenceBody = {
      source_unit_id: source.source_unit_id,
      document_id: source.document_id,
      quotation,
      quotation_sha256: sha256(quotation),
      start_byte: source.start_byte + relativeStart,
      end_byte: source.start_byte + relativeStart + Buffer.byteLength(quotation, 'utf8'),
      verification_state: 'EXACT_UNIQUE_MATCH'
    };
    const identity = {
    concept_id: conceptId,
    source_unit_id: `source-unit:${unit}`,
    document_id: 'document:metsera',
    value,
    evidence: {
      evidence_span_id: contentId('evidence-span', evidenceBody),
      ...evidenceBody
    },
    producer_model_run_id: `model-run:${id}`,
    extraction_profile_id: 'storylines-process-extraction',
    extraction_profile_version: '1.0.0',
    field_evidence: Object.fromEntries(Object.keys(value).map(key => [key,
      { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }]))
    };
    return ({ candidate_id: contentId('candidate', identity), ...identity,
      supporting_evidence: [], supporting_evidence_span_ids: [] });
  };
  const riskQuotation = SOURCE_TEXT[87].slice(SOURCE_TEXT[87].indexOf('In particular'));
  const candidates = [
    candidate('willingness', 'bid.proposal', 79, { bidder: 'Party 1', target: 'Metsera', proposal_date: '2025-09-20', consideration: 'Approximately $87.00 per share, including $50.00 in cash.' }),
    candidate('term-sheet', 'bid.proposal', 81, { bidder: 'Party 1', target: 'Metsera', proposal_date: 'September 20, 2025', consideration: '$50.00 cash funding and dividend plus up to $37.00 under a CVR.', proposal_label: 'September 20 Party 1 Term Sheet' }),
    candidate('adjusted-proposal', 'bid.proposal', 82, { bidder: 'Party 1', target: 'Metsera', proposal_date: 'September 20–21, 2025', consideration: 'Four adjusted CVR milestones.', proposal_label: 'September 20 Party 1 Proposal' }),
    candidate('change', 'bid.change', 82, { change_date: 'September 20–21, 2025', prior_bid_reference: { kind: 'CANDIDATE', candidate_id: 'candidate:term-sheet', concept_id: 'bid.proposal', evidence_span_id: 'evidence-span:term-sheet' }, revised_bid_reference: null, change_type: 'OTHER', description: 'The term sheet was adjusted.' }),
    candidate('risk', 'board.regulatory_delay_risk_assessment', 87, { decision_maker: 'the Board', bidder: 'Party 1', potential_closing_delay: 'up to 24 months', outside_date_status: 'being discussed', risk: 'Closing could be delayed or might not occur.' }, riskQuotation)
  ];
  const byProducer = new Map(candidates.map(row => [row.producer_model_run_id.split(':').at(-1), row.candidate_id]));
  const change = candidates.find(row => row.producer_model_run_id === 'model-run:change');
  change.value.prior_bid_reference.candidate_id = byProducer.get('term-sheet');
  change.candidate_id = contentId('candidate', {
    concept_id: change.concept_id, value: change.value, document_id: change.document_id,
    source_unit_id: change.source_unit_id, evidence: change.evidence,
    producer_model_run_id: change.producer_model_run_id,
    extraction_profile_id: change.extraction_profile_id,
    extraction_profile_version: change.extraction_profile_version,
    field_evidence: change.field_evidence
  });
  return identifiedSnapshot({
    section_manifest: { section_manifest_id: 'section-manifest:metsera', units: units.map(({ text, ...row }) => row) },
    source_units: units.map(({ sequence_index, ...row }) => row),
    candidates
  });
}

function structuralGroupSnapshot() {
  const snapshot = snapshotFixture();
  const extraText = 'A separate Party 2 proposal row.';
  const extra = { source_unit_id: 'source-unit:88', document_id: 'document:metsera',
    start_byte: SOURCE_BOUNDS[87][1] + 1,
    end_byte: SOURCE_BOUNDS[87][1] + 1 + Buffer.byteLength(extraText, 'utf8'),
    text: extraText, text_sha256: sha256(extraText) };
  snapshot.source_units.push(extra);
  snapshot.section_manifest.units.push({ ...extra, text: undefined, sequence_index: 87 });
  const groupSizes = [2, 1, 2, 1];
  let cursor = 0;
  const unitProvenance = [];
  const groups = groupSizes.map((size, groupIndex) => {
    const selected = snapshot.section_manifest.units.slice(cursor, cursor + size);
    cursor += size;
    const members = selected.map((unit, memberIndex) => {
      const paragraphId = `paragraph:${unit.source_unit_id}`;
      unitProvenance.push({ source_unit_id: unit.source_unit_id,
        paragraph_ref: { paragraph_id: paragraphId, start_byte: unit.start_byte,
          end_byte: unit.end_byte, fragment_index: 0, fragment_count: 1, text_kind: 'paragraph' } });
      return { source_unit_id: unit.source_unit_id, start_byte: unit.start_byte,
        end_byte: unit.end_byte, text_sha256: unit.text_sha256, paragraph_id: paragraphId,
        paragraph_fragment_index: 0, paragraph_fragment_count: 1,
        group_member_index: memberIndex, group_member_count: selected.length };
    });
    const body = { schema: 'storylines-source-unit-structural-group/1.0.0',
      document_id: 'document:metsera', group_kind: 'TABLE_ROW', group_tag_name: 'tr',
      group_raw_start_byte: 1000 + groupIndex * 100,
      group_raw_end_byte: 1050 + groupIndex * 100,
      group_structural_signature: `row-${groupIndex}`, members };
    const group = { structural_group_id: createStructuralGroupId(body), ...body };
    members.forEach(member => {
      const row = unitProvenance.find(item => item.source_unit_id === member.source_unit_id);
      row.structural_group_ref = { structural_group_id: group.structural_group_id,
        group_member_index: member.group_member_index, group_member_count: member.group_member_count };
    });
    return group;
  });
  snapshot.section_manifest = { ...snapshot.section_manifest,
    collection_version: STRUCTURAL_RANGE_COLLECTION_VERSION_V2,
    document_id: 'document:metsera', structural_groups: groups, unit_provenance: unitProvenance };
  snapshot.section_manifest.section_manifest_id = contentId('ordered-section-manifest',
    Object.fromEntries(Object.entries(snapshot.section_manifest)
      .filter(([key]) => key !== 'section_manifest_id')));
  snapshot.extraction_profile = structuredClone(PHASE2_PROCESS_PROFILE);
  remintSnapshot(snapshot);
  return snapshot;
}

function structuralProfile(overrides = {}) {
  const profile = structuredClone(PHASE2_STRUCTURAL_GROUP_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE);
  Object.assign(profile.limits, overrides);
  return profile;
}

test('planner groups nearby candidates into bounded source-order windows without claiming global contradiction coverage', () => {
  const snapshot = snapshotFixture();
  const batches = planCandidateSourceAuditBatches({
    analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id)
  });

  assert.equal(Object.isFrozen(CANDIDATE_SOURCE_AUDIT_PROFILE), true);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].target_candidate_ids.length, 5);
  assert.deepEqual(batches[0].source_units.map(row => row.source_unit_id), [
    'source-unit:79', 'source-unit:80', 'source-unit:81', 'source-unit:82', 'source-unit:87'
  ]);
  assert.equal(batches[0].coverage.scope, 'CHECKED_SOURCE_UNITS_ONLY');
  assert.equal(batches[0].coverage.absence_of_other_contradictions, 'NOT_CLAIMED');
  assert.match(batches[0].audit_batch_id, /^candidate-source-audit-batch:[a-f0-9]{64}$/);
  assert.ok(batches.every(batch => Buffer.byteLength(JSON.stringify(batch), 'utf8')
    <= CANDIDATE_SOURCE_AUDIT_PROFILE.limits.max_batch_bytes));

  const reversed = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [...snapshot.candidates].reverse().map(row => row.candidate_id) });
  assert.deepEqual(reversed, batches);
});

test('structural audit profile selects complete current and following groups without crossing the allowance', () => {
  const snapshot = structuralGroupSnapshot();
  const target = snapshot.candidates[0].candidate_id;
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [target],
    profile: PHASE2_STRUCTURAL_GROUP_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: batch => Buffer.byteLength(JSON.stringify(batch), 'utf8') });
  assert.deepEqual(batches[0].source_units.map(row => row.source_unit_id), [
    'source-unit:79', 'source-unit:80', 'source-unit:81', 'source-unit:82', 'source-unit:87'
  ]);
  assert.equal(batches[0].source_units.some(row => row.source_unit_id === 'source-unit:88'), false);
  assert.equal(batches[0].contract_version,
    PHASE2_STRUCTURAL_GROUP_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE.contract_version);
});

test('structural audit candidate and omission windows keep every member of one group', () => {
  const snapshot = structuralGroupSnapshot();
  const profile = structuralProfile({ preceding_structural_groups: 0,
    following_structural_groups: 0, max_source_units_per_batch: 2 });
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [snapshot.candidates[0].candidate_id], profile,
    rendered_prompt_byte_count: batch => Buffer.byteLength(JSON.stringify(batch), 'utf8') });
  assert.deepEqual(batches[0].source_units.map(row => row.source_unit_id),
    ['source-unit:79', 'source-unit:80']);
  const omission = batches.find(batch => batch.omission_target_source_unit_ids?.includes('source-unit:82'));
  assert.ok(omission);
  assert.deepEqual(omission.source_units.map(row => row.source_unit_id),
    ['source-unit:82', 'source-unit:87']);
});

test('structural audit keeps exact supporting evidence outside the group allowance', () => {
  const snapshot = structuralGroupSnapshot();
  const willingness = snapshot.candidates.find(row => row.producer_model_run_id === 'model-run:willingness');
  const risk = snapshot.candidates.find(row => row.producer_model_run_id === 'model-run:risk');
  risk.supporting_evidence = [structuredClone(willingness.evidence)];
  risk.supporting_evidence_span_ids = [willingness.evidence.evidence_span_id];
  remintSnapshot(snapshot);
  const profile = structuralProfile({ preceding_structural_groups: 0,
    following_structural_groups: 0, max_source_units_per_batch: 3 });
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [risk.candidate_id], profile,
    rendered_prompt_byte_count: batch => Buffer.byteLength(JSON.stringify(batch), 'utf8') });
  assert.deepEqual(batches[0].source_units.map(row => row.source_unit_id),
    ['source-unit:79', 'source-unit:82', 'source-unit:87']);
});

test('structural audit keeps direct-reference evidence outside the group allowance', () => {
  const snapshot = structuralGroupSnapshot();
  const termSheet = snapshot.candidates.find(row => row.producer_model_run_id === 'model-run:term-sheet');
  const change = snapshot.candidates.find(row => row.producer_model_run_id === 'model-run:change');
  change.value.prior_bid_reference.evidence_span_id = termSheet.evidence.evidence_span_id;
  remintCandidate(change);
  remintSnapshot(snapshot);
  const profile = structuralProfile({ preceding_structural_groups: 0,
    following_structural_groups: 0, max_source_units_per_batch: 3 });
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [change.candidate_id], profile,
    rendered_prompt_byte_count: batch => Buffer.byteLength(JSON.stringify(batch), 'utf8') });
  assert.deepEqual(batches[0].source_units.map(row => row.source_unit_id),
    ['source-unit:81', 'source-unit:82', 'source-unit:87']);
  assert.deepEqual(batches[0].reference_candidate_ids, [termSheet.candidate_id]);
});

test('structural audit refuses invalid or unavailable group projections before prompt sizing', () => {
  const base = structuralGroupSnapshot();
  const invalid = [
    snapshot => { snapshot.section_manifest.structural_groups[0].members[0].group_member_count += 1; },
    snapshot => { snapshot.section_manifest.unit_provenance[0].structural_group_ref.group_member_index += 1; },
    snapshot => { snapshot.section_manifest.structural_groups.push(
      structuredClone(snapshot.section_manifest.structural_groups[0])); }
  ];
  for (const mutate of invalid) {
    const snapshot = structuredClone(base);
    mutate(snapshot);
    remintSnapshot(snapshot);
    let promptSizes = 0;
    assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
      target_candidate_ids: [snapshot.candidates[0].candidate_id],
      profile: PHASE2_STRUCTURAL_GROUP_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE,
      rendered_prompt_byte_count: () => { promptSizes += 1; return 1; } }),
    /SOURCE_AUDIT_STRUCTURAL_GROUP_MANIFEST_INVALID/);
    assert.equal(promptSizes, 0);
  }
  const v1 = snapshotFixture();
  v1.extraction_profile = structuredClone(PHASE2_PROCESS_PROFILE);
  remintSnapshot(v1);
  let promptSizes = 0;
  assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: v1,
    target_candidate_ids: [v1.candidates[0].candidate_id],
    profile: PHASE2_STRUCTURAL_GROUP_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: () => { promptSizes += 1; return 1; } }),
  /SOURCE_AUDIT_STRUCTURAL_GROUP_COLLECTION_REQUIRED/);
  assert.equal(promptSizes, 0);
});

test('structural audit refuses re-signed provenance and document rebinding before prompt sizing', () => {
  const cases = [
    snapshot => {
      snapshot.section_manifest.unit_provenance.push({ source_unit_id: 'source-unit:outside',
        paragraph_ref: { paragraph_id: 'paragraph:outside', start_byte: 1, end_byte: 2,
          fragment_index: 0, fragment_count: 1, text_kind: 'paragraph' },
        structural_group_ref: structuredClone(
          snapshot.section_manifest.unit_provenance[0].structural_group_ref) });
    },
    snapshot => {
      snapshot.section_manifest.document_id = 'document:other';
      snapshot.section_manifest.structural_groups.forEach(group => { group.document_id = 'document:other'; });
      remintStructuralGroups(snapshot);
    }
  ];
  for (const mutate of cases) {
    const snapshot = structuralGroupSnapshot();
    mutate(snapshot);
    remintManifest(snapshot);
    let promptSizes = 0;
    assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
      target_candidate_ids: [snapshot.candidates[0].candidate_id],
      profile: PHASE2_STRUCTURAL_GROUP_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE,
      rendered_prompt_byte_count: () => { promptSizes += 1; return 1; } }),
    /SOURCE_AUDIT_STRUCTURAL_GROUP_MANIFEST_INVALID/);
    assert.equal(promptSizes, 0);
  }
});

test('structural audit refuses malformed re-signed paragraph provenance before prompt sizing', () => {
  const mutations = [
    ref => { delete ref.text_kind; },
    ref => { ref.start_byte = ref.end_byte + 1; },
    ref => { ref.fragment_count = 2; }
  ];
  for (const mutate of mutations) {
    const snapshot = structuralGroupSnapshot();
    mutate(snapshot.section_manifest.unit_provenance[0].paragraph_ref);
    remintManifest(snapshot);
    let promptSizes = 0;
    assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
      target_candidate_ids: [snapshot.candidates[0].candidate_id],
      profile: PHASE2_STRUCTURAL_GROUP_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE,
      rendered_prompt_byte_count: () => { promptSizes += 1; return 1; } }),
    /SOURCE_AUDIT_STRUCTURAL_GROUP_MANIFEST_INVALID/);
    assert.equal(promptSizes, 0);
  }
});

test('structural audit refuses re-signed negative canonical coordinates before prompt sizing', () => {
  const snapshot = structuralGroupSnapshot();
  snapshot.candidates = [];
  const shift = row => {
    row.start_byte -= 1_000_000;
    row.end_byte -= 1_000_000;
  };
  snapshot.source_units.forEach(shift);
  snapshot.section_manifest.units.forEach(shift);
  snapshot.section_manifest.unit_provenance.forEach(row => shift(row.paragraph_ref));
  snapshot.section_manifest.structural_groups.forEach(group => group.members.forEach(shift));
  remintStructuralGroups(snapshot);
  remintManifest(snapshot);
  let promptSizes = 0;
  assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [],
    profile: PHASE2_STRUCTURAL_GROUP_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: () => { promptSizes += 1; return 1; } }),
  /SOURCE_AUDIT_STRUCTURAL_GROUP_MANIFEST_INVALID/);
  assert.equal(promptSizes, 0);
});

test('structural audit refuses a fully re-signed paragraph split across adjacent groups', () => {
  const snapshot = structuralGroupSnapshot();
  snapshot.candidates = [];
  const [firstUnit, secondUnit] = snapshot.section_manifest.units;
  const secondSource = snapshot.source_units
    .find(unit => unit.source_unit_id === secondUnit.source_unit_id);
  secondSource.text = ` ${secondSource.text}`;
  secondSource.start_byte -= 1;
  secondSource.text_sha256 = sha256(secondSource.text);
  secondUnit.start_byte = secondSource.start_byte;
  secondUnit.text_sha256 = secondSource.text_sha256;
  const [firstProvenance, secondProvenance] = snapshot.section_manifest.unit_provenance;
  for (const [index, provenance] of [firstProvenance, secondProvenance].entries()) {
    provenance.paragraph_ref = { paragraph_id: 'paragraph:split', start_byte: firstUnit.start_byte,
      end_byte: secondUnit.end_byte, fragment_index: index, fragment_count: 2,
      text_kind: 'paragraph' };
  }
  const [firstGroup, secondGroup] = snapshot.section_manifest.structural_groups;
  const moved = firstGroup.members.pop();
  moved.start_byte = secondSource.start_byte;
  moved.text_sha256 = secondSource.text_sha256;
  secondGroup.members.unshift(moved);
  for (const group of [firstGroup, secondGroup]) {
    group.members.forEach((member, index, members) => {
      const provenance = snapshot.section_manifest.unit_provenance
        .find(row => row.source_unit_id === member.source_unit_id);
      member.paragraph_id = provenance.paragraph_ref.paragraph_id;
      member.paragraph_fragment_index = provenance.paragraph_ref.fragment_index;
      member.paragraph_fragment_count = provenance.paragraph_ref.fragment_count;
      member.group_member_index = index;
      member.group_member_count = members.length;
      provenance.structural_group_ref.structural_group_id = group.structural_group_id;
      provenance.structural_group_ref.group_member_index = index;
      provenance.structural_group_ref.group_member_count = members.length;
    });
  }
  remintStructuralGroups(snapshot);
  remintManifest(snapshot);
  let promptSizes = 0;
  assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [],
    profile: PHASE2_STRUCTURAL_GROUP_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: () => { promptSizes += 1; return 1; } }),
  /SOURCE_AUDIT_STRUCTURAL_GROUP_MANIFEST_INVALID/);
  assert.equal(promptSizes, 0);
});

test('structural audit refuses fully re-signed overlapping canonical units before prompt sizing', () => {
  const snapshot = structuralGroupSnapshot();
  snapshot.candidates = [];
  const secondManifestUnit = snapshot.section_manifest.units[1];
  const secondSourceUnit = snapshot.source_units
    .find(unit => unit.source_unit_id === secondManifestUnit.source_unit_id);
  const secondProvenance = snapshot.section_manifest.unit_provenance[1];
  const secondGroupMember = snapshot.section_manifest.structural_groups
    .flatMap(group => group.members)
    .find(member => member.source_unit_id === secondManifestUnit.source_unit_id);
  for (const row of [secondSourceUnit, secondManifestUnit, secondProvenance.paragraph_ref,
    secondGroupMember]) {
    row.start_byte -= 2;
    row.end_byte -= 2;
  }
  remintStructuralGroups(snapshot);
  remintManifest(snapshot);
  let promptSizes = 0;
  assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [],
    profile: PHASE2_STRUCTURAL_GROUP_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: () => { promptSizes += 1; return 1; } }),
  /SOURCE_AUDIT_STRUCTURAL_GROUP_MANIFEST_INVALID/);
  assert.equal(promptSizes, 0);
});

test('structural audit refuses a fully re-signed reversal of canonical byte order', () => {
  const snapshot = structuralGroupSnapshot();
  snapshot.section_manifest.units.reverse().forEach((unit, index) => { unit.sequence_index = index; });
  snapshot.section_manifest.structural_groups.reverse().forEach(group => {
    group.members.reverse().forEach((member, index, members) => {
      member.group_member_index = index;
      member.group_member_count = members.length;
    });
  });
  const order = new Map(snapshot.section_manifest.units.map((unit, index) => [unit.source_unit_id, index]));
  snapshot.section_manifest.unit_provenance.sort((left, right) =>
    order.get(left.source_unit_id) - order.get(right.source_unit_id));
  snapshot.section_manifest.unit_provenance.forEach(row => {
    const group = snapshot.section_manifest.structural_groups.find(candidate => candidate.members
      .some(member => member.source_unit_id === row.source_unit_id));
    const member = group.members.find(candidate => candidate.source_unit_id === row.source_unit_id);
    row.structural_group_ref.group_member_index = member.group_member_index;
    row.structural_group_ref.group_member_count = member.group_member_count;
  });
  remintStructuralGroups(snapshot);
  remintManifest(snapshot);
  let promptSizes = 0;
  assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [snapshot.candidates[0].candidate_id],
    profile: PHASE2_STRUCTURAL_GROUP_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: () => { promptSizes += 1; return 1; } }),
  /SOURCE_AUDIT_STRUCTURAL_GROUP_MANIFEST_INVALID/);
  assert.equal(promptSizes, 0);
});

test('structural audit verifies the re-signed V2 manifest content identity before prompt sizing', () => {
  const snapshot = structuralGroupSnapshot();
  snapshot.section_manifest.section_manifest_id = `ordered-section-manifest:${'0'.repeat(64)}`;
  remintSnapshot(snapshot);
  let promptSizes = 0;
  assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [snapshot.candidates[0].candidate_id],
    profile: PHASE2_STRUCTURAL_GROUP_COMPACT_OMISSION_SOURCE_AUDIT_PROFILE,
    rendered_prompt_byte_count: () => { promptSizes += 1; return 1; } }),
  /SOURCE_AUDIT_STRUCTURAL_GROUP_MANIFEST_INVALID/);
  assert.equal(promptSizes, 0);
});

test('structural audit refuses an indivisible group that exceeds the unit cap', () => {
  const snapshot = structuralGroupSnapshot();
  const profile = structuralProfile({ preceding_structural_groups: 0,
    following_structural_groups: 0, max_source_units_per_batch: 1 });
  assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [snapshot.candidates[0].candidate_id], profile,
    rendered_prompt_byte_count: batch => Buffer.byteLength(JSON.stringify(batch), 'utf8') }),
  /SOURCE_AUDIT_BATCH_BOUND_EXCEEDED/);
});

test('planner accepts a pinned development excerpt with its actual source identity and hash', () => {
  const excerpt = developmentExcerpts.excerpts[0];
  const evidenceBody = { document_id: excerpt.document_id, source_unit_id: excerpt.source_unit_id,
    start_byte: excerpt.start_byte, end_byte: excerpt.end_byte, quotation: excerpt.text,
    quotation_sha256: excerpt.text_sha256, verification_state: 'EXACT_UNIQUE_MATCH' };
  const identity = { concept_id: 'bid.proposal',
    source_unit_id: excerpt.source_unit_id, document_id: excerpt.document_id,
    value: { bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-06-02',
      consideration: '$30.00 per share in cash', proposal_label: 'June 2 Pfizer Proposal' },
    evidence: { evidence_span_id: contentId('evidence-span', evidenceBody), ...evidenceBody },
    producer_model_run_id: 'model-run:pinned-development-excerpt',
    extraction_profile_id: 'storylines-process-extraction', extraction_profile_version: '1.0.0',
    field_evidence: { bidder: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
      target: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
      proposal_date: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
      consideration: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] },
      proposal_label: { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] } } };
  const snapshot = identifiedSnapshot({
    section_manifest: { section_manifest_id: 'section-manifest:pinned-development-excerpt', units: [{
      sequence_index: 0, source_unit_id: excerpt.source_unit_id, document_id: excerpt.document_id,
      start_byte: excerpt.start_byte, end_byte: excerpt.end_byte, text_sha256: excerpt.text_sha256
    }] },
    source_units: [{ source_unit_id: excerpt.source_unit_id, document_id: excerpt.document_id,
      start_byte: excerpt.start_byte, end_byte: excerpt.end_byte, text_sha256: excerpt.text_sha256, text: excerpt.text }],
    candidates: [{ candidate_id: contentId('candidate', identity), ...identity,
      supporting_evidence: [], supporting_evidence_span_ids: [] }]
  });

  const [batch] = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [snapshot.candidates[0].candidate_id] });
  assert.equal(batch.source_units[0].source_unit_id,
    'source-unit:0099e23e041dd797ce3a12ac634fb4e98190b567491d671b3e5ac6ace4c467dc');
  assert.equal(batch.source_units[0].text_sha256,
    'bdbb1300329073af1314a96bbe41b7a3aac584be5c089449e9e339a1bc3b333f');
});

test('planner rejects an altered candidate that retains its former identity', () => {
  const snapshot = snapshotFixture();
  snapshot.candidates[0].value.consideration = 'Altered value';
  remintSnapshot(snapshot);
  assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id) }),
  /SOURCE_AUDIT_CANDIDATE_IDENTITY_INVALID/);
});

test('planner rejects altered source context retained under an old snapshot identity', () => {
  const snapshot = snapshotFixture();
  const source = snapshot.source_units.find(row => row.source_unit_id === 'source-unit:80');
  source.text = `X${source.text.slice(1)}`;
  source.text_sha256 = sha256(source.text);
  snapshot.section_manifest.units.find(row => row.source_unit_id === source.source_unit_id).text_sha256
    = source.text_sha256;
  assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id) }),
  /SOURCE_AUDIT_SNAPSHOT_IDENTITY_INVALID/);
});

test('planner uses manifest neighbours when sequence indexes are sparse', () => {
  const snapshot = snapshotFixture();
  snapshot.section_manifest.units.forEach((unit, position) => { unit.sequence_index = position * 10; });
  remintSnapshot(snapshot);
  const risk = snapshot.candidates.find(row => row.producer_model_run_id === 'model-run:risk');
  const [batch] = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [risk.candidate_id] });
  assert.deepEqual(batch.source_units.map(row => row.source_unit_id),
    ['source-unit:82', 'source-unit:87']);
  assert.equal(batch.source_units[0].sequence_index, 30);
  assert.equal(batch.source_units[1].sequence_index, 40);
});

test('planner includes every exact supporting-evidence unit outside the local window', () => {
  const snapshot = snapshotFixture();
  const willingness = snapshot.candidates.find(row => row.producer_model_run_id === 'model-run:willingness');
  const risk = snapshot.candidates.find(row => row.producer_model_run_id === 'model-run:risk');
  risk.supporting_evidence = [structuredClone(willingness.evidence)];
  risk.supporting_evidence_span_ids = [willingness.evidence.evidence_span_id];
  remintSnapshot(snapshot);
  const [batch] = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: [risk.candidate_id] });
  assert.deepEqual(batch.source_units.map(row => row.source_unit_id),
    ['source-unit:79', 'source-unit:82', 'source-unit:87']);
});

test('planner splits a long consecutive run into grouped bounded batches instead of one request per fact', () => {
  const snapshot = snapshotFixture();
  const profile = structuredClone(CANDIDATE_SOURCE_AUDIT_PROFILE);
  profile.limits.preceding_source_units = 0;
  profile.limits.following_source_units = 0;
  profile.limits.max_source_units_per_batch = 2;
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id), profile });

  assert.equal(batches.length, 3);
  assert.ok(batches.every(batch => batch.source_units.length <= 2));
  assert.ok(batches.some(batch => batch.target_candidate_ids.length > 1));
});

function citation(sourceUnitId, quotation) {
  return { source_unit_id: sourceUnitId, quotation };
}

function fieldSupport(candidate, origin = 'CANDIDATE_QUOTATION') {
  return Object.entries(candidate.value).filter(([, value]) => value != null).map(([field]) => ({
    json_pointer: `/${field}`,
    origin,
    citations: [citation(candidate.source_unit_id, candidate.evidence.quotation)]
  }));
}

function sourceFinding(kind, value, sourceUnitId, quotation, extra = {}) {
  return { kind, value, citations: [citation(sourceUnitId, quotation)], ...extra };
}

test('bundle preserves raw candidates while projecting source-backed proposal, reconstruction and dependency issues', () => {
  const snapshot = snapshotFixture();
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id) });
  const byProducer = new Map(snapshot.candidates.map(row => [row.producer_model_run_id, row]));
  const willingness = byProducer.get('model-run:willingness');
  const termSheet = byProducer.get('model-run:term-sheet');
  const adjusted = byProducer.get('model-run:adjusted-proposal');
  const change = byProducer.get('model-run:change');
  const risk = byProducer.get('model-run:risk');
  const outputs = [{
    audit_batch_id: batches[0].audit_batch_id,
    findings: [
      {
        candidate_id: willingness.candidate_id,
        field_support: fieldSupport(willingness),
        source_findings: [
          sourceFinding('PROPOSAL_BASIS', 'NONE', 'source-unit:79', 'would only be willing to transact'),
          sourceFinding('DOCUMENT_ORIGIN', 'BIDDER_SIDE', 'source-unit:79', 'the representatives of Party 1 stated that they would only be willing to transact'),
          sourceFinding('COMMUNICATION_FORM', 'NEGOTIATING_POSITION', 'source-unit:79', 'would only be willing to transact'),
          sourceFinding('COMPOSITION', 'SELF_CONTAINED', 'source-unit:79', 'at a value of approximately $87.00 per share of Metsera common stock'),
          sourceFinding('ATTRIBUTED_LATER_NEGATIVE', 'SOURCE_REPORTS_NO_CONCRETE_PROPOSAL', 'source-unit:80', 'had not made a concrete proposal since the September 11 Party 1 Proposal', {
            attribution: 'members of Metsera management and Board and representatives of Paul, Weiss',
            temporal_wording: 'since the September 11 Party 1 Proposal'
          })
        ]
      },
      {
        candidate_id: termSheet.candidate_id,
        field_support: fieldSupport(termSheet),
        source_findings: [
          sourceFinding('PROPOSAL_BASIS', 'NONE', 'source-unit:81', 'the detailed term sheet as directed by the Board'),
          sourceFinding('DOCUMENT_ORIGIN', 'TARGET_SIDE', 'source-unit:81', 'representatives of Paul, Weiss sent to representatives of Party 1’s legal counsel'),
          sourceFinding('COMMUNICATION_FORM', 'TARGET_TERM_SHEET', 'source-unit:81', 'the detailed term sheet as directed by the Board'),
          sourceFinding('COMPOSITION', 'SELF_CONTAINED', 'source-unit:81', 'the “September 20 Party 1 Term Sheet”')
        ]
      },
      {
        candidate_id: adjusted.candidate_id,
        field_support: fieldSupport(adjusted),
        source_findings: [
          sourceFinding('PROPOSAL_BASIS', 'SOURCE_LABELLED_RESULT', 'source-unit:82', 'the “September 20 Party 1 Proposal”'),
          sourceFinding('DOCUMENT_ORIGIN', 'JOINT', 'source-unit:82', 'representatives of Metsera and Party 1 and their respective advisors'),
          sourceFinding('COMMUNICATION_FORM', 'JOINTLY_AGREED_ADJUSTMENT', 'source-unit:82', 'ultimately agreed on, the CVR milestones'),
          sourceFinding('COMPOSITION', 'BASE_PLUS_ADJUSTMENTS', 'source-unit:82', 'the September 20 Party 1 Term Sheet as adjusted by these discussions')
        ]
      },
      { candidate_id: change.candidate_id, field_support: fieldSupport(change), source_findings: [] }
    ],
    audit_proposals: [{
      proposal_kind: 'NORMALISED_CANDIDATE_VALUE',
      candidate_id: adjusted.candidate_id,
      proposed_value: {
        bidder: 'Party 1', target: 'Metsera', proposal_date: 'September 20–21, 2025',
        consideration: '$50.00 cash funding and dividend chain plus one CVR for up to $37.00 with the four adjusted milestones.',
        proposal_label: 'September 20 Party 1 Proposal'
      },
      field_support: [
        ...fieldSupport(adjusted).filter(row => row.json_pointer !== '/consideration'),
        { json_pointer: '/consideration', origin: 'MULTI_UNIT_COMPOSITION', citations: [
          citation('source-unit:81', 'Party 1 would pay Metsera $50.00 in cash per share of Metsera common stock'),
          citation('source-unit:81', 'Metsera would pay a dividend of $50.00 in cash per share of Metsera common stock'),
          citation('source-unit:81', 'one non-tradeable CVR representing the right to receive up to $37.00 in cash'),
          citation('source-unit:82', 'ultimately agreed on, the CVR milestones as follows: (i) $7.50 upon FDA approval of MET-097i for chronic weight management by September 30, 2029; (ii) $7.50 upon FDA approval of the monthly dosed MET-097i for chronic weight management by December 31, 2029; (iii) $11.00 upon FDA approval of the monthly dosed co-formulated combination MET-097i and MET-233i for chronic weight management by March 31, 2032; and (iv) $11.00 on the earlier of (a) FDA approval of an oral product candidate for chronic weight management or (b) $2.0 billion in four consecutive quarters of net sales of products that include any product candidates, in each case, by December 31, 2031')
        ] }
      ],
      consideration_components: [
        { component_key: 'cash-funding-dividend-chain', economic_chain_id: 'cash-50-chain', counting_role: 'COUNT_ONCE', citations: [
          citation('source-unit:81', 'Party 1 would pay Metsera $50.00 in cash per share of Metsera common stock'),
          citation('source-unit:81', 'Metsera would pay a dividend of $50.00 in cash per share of Metsera common stock')
        ] },
        { component_key: 'contingent-cvr', economic_chain_id: 'cvr-37-chain', counting_role: 'COUNT_ONCE', citations: [
          citation('source-unit:81', 'one non-tradeable CVR representing the right to receive up to $37.00 in cash'),
          citation('source-unit:82', 'ultimately agreed on, the CVR milestones as follows')
        ] }
      ]
    }]
  }];
  const riskFinding = {
      candidate_id: risk.candidate_id,
      field_support: fieldSupport(risk).map(row => row.json_pointer === '/bidder' ? {
        json_pointer: '/bidder', origin: 'SAME_UNIT_CONTEXT',
        citations: [citation('source-unit:87', 'a transaction with Party 1 presented a variety of risks')]
      } : row),
      source_findings: []
    };
  if (batches.length === 1) outputs[0].findings.push(riskFinding);
  else outputs.push({ audit_batch_id: batches[1].audit_batch_id,
    findings: [riskFinding], audit_proposals: [] });

  const before = JSON.stringify(snapshot);
  const bundle = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches, outputs });
  const projection = projectCandidateSourceAuditIssues(bundle);

  assert.equal(JSON.stringify(snapshot), before);
  assert.match(bundle.candidate_source_audit_id, /^candidate-source-audit:[a-f0-9]{64}$/);
  assert.equal(bundle.coverage.scope, 'CHECKED_SOURCE_UNITS_ONLY');
  assert.equal(bundle.coverage.field_support_state, 'COMPLETE_FOR_CHECKED_SOURCE_UNITS');
  assert.equal(bundle.coverage.proposal_semantics_state, 'COMPLETE_FOR_CHECKED_SOURCE_UNITS');
  assert.equal(bundle.coverage.normalisation_state, 'COMPLETE_FOR_CHECKED_SOURCE_UNITS');
  assert.equal(bundle.coverage.absence_of_other_contradictions, 'NOT_CLAIMED');
  assert.equal(bundle.audit_proposals[0].proposal_state, 'MACHINE_PROPOSED');
  assert.equal(bundle.audit_proposals[0].consideration_components.length, 2);
  assert.equal(new Set(bundle.audit_proposals[0].consideration_components.map(row => row.economic_chain_id)).size, 2);
  assert.ok(bundle.field_support_assessments.find(row => row.candidate_id === risk.candidate_id)
    .field_support.find(row => row.json_pointer === '/bidder').evidence_span_ids.length === 1);
  assert.deepEqual(projection.candidate_issues.find(row => row.candidate_id === willingness.candidate_id).issue_codes,
    ['ATTRIBUTED_LATER_NEGATIVE', 'NEGOTIATING_POSITION_NOT_PROPOSAL', 'PROPOSAL_BASIS_NOT_ESTABLISHED']);
  assert.deepEqual(projection.candidate_issues.find(row => row.candidate_id === termSheet.candidate_id).issue_codes,
    ['PROPOSAL_BASIS_NOT_ESTABLISHED', 'TARGET_ORIGINATED_TERM_SHEET']);
  assert.equal(projection.candidate_issues.some(row => row.candidate_id === adjusted.candidate_id), false);
  assert.deepEqual(projection.dependency_issues, [{
    candidate_id: change.candidate_id,
    depends_on_candidate_id: termSheet.candidate_id,
    issue_codes: ['DEPENDENCY_SOURCE_AUDIT_ISSUE']
  }]);
  assert.equal(projection.projection_version, SOURCE_AUDIT_ISSUE_PROJECTION_VERSION);
  const neutral = structuredClone(bundle);
  const neutralAssessment = neutral.field_support_assessments
    .find(row => row.candidate_id === willingness.candidate_id);
  neutralAssessment.source_findings.find(row => row.kind === 'PROPOSAL_BASIS').value = 'BIDDER_COMMUNICATION';
  neutralAssessment.source_findings.find(row => row.kind === 'COMMUNICATION_FORM').value = 'CONCRETE_PROPOSAL';
  neutralAssessment.source_findings.find(row => row.kind === 'ATTRIBUTED_LATER_NEGATIVE').value = 'OTHER';
  neutral.candidates.find(row => row.candidate_id === change.candidate_id)
    .value.prior_bid_reference.candidate_id = willingness.candidate_id;
  const neutralProjection = projectCandidateSourceAuditIssues(neutral);
  assert.equal(neutralAssessment.source_findings.some(row => row.kind === 'ATTRIBUTED_LATER_NEGATIVE'
    && row.value === 'OTHER'), true);
  assert.equal(neutralProjection.candidate_issues.some(row => row.candidate_id === willingness.candidate_id), false);
  assert.equal(neutralProjection.dependency_issues.some(row => row.candidate_id === change.candidate_id
    && row.depends_on_candidate_id === willingness.candidate_id), false);
  const independent = structuredClone(neutral);
  independent.field_support_assessments.find(row => row.candidate_id === willingness.candidate_id)
    .source_findings.find(row => row.kind === 'PROPOSAL_BASIS').value = 'NONE';
  const independentProjection = projectCandidateSourceAuditIssues(independent);
  assert.deepEqual(independentProjection.candidate_issues.find(row => row.candidate_id === willingness.candidate_id)
    .issue_codes, ['PROPOSAL_BASIS_NOT_ESTABLISHED']);
  assert.ok(independentProjection.dependency_issues.some(row => row.candidate_id === change.candidate_id
    && row.depends_on_candidate_id === willingness.candidate_id));
  const legacyProjection = projectCandidateSourceAuditIssues(neutral,
    { issue_projection_version: LEGACY_SOURCE_AUDIT_ISSUE_PROJECTION_VERSION });
  assert.ok(legacyProjection.candidate_issues.find(row => row.candidate_id === willingness.candidate_id)
    .issue_codes.includes('ATTRIBUTED_LATER_NEGATIVE'));
  assert.ok(legacyProjection.dependency_issues.some(row => row.candidate_id === change.candidate_id
    && row.depends_on_candidate_id === willingness.candidate_id));
  assert.equal(Object.hasOwn(legacyProjection, 'projection_version'), false);
  assert.throws(() => projectCandidateSourceAuditIssues(neutral,
    { issue_projection_version: 'storylines-candidate-source-audit-issue-projection/unknown' }),
  /SOURCE_AUDIT_ISSUE_PROJECTION_VERSION_UNSUPPORTED/);
  assert.equal(JSON.stringify(bundle).includes('ACCEPTED'), false);
  assert.equal(JSON.stringify(bundle).includes('REJECTED'), false);
  assert.equal(JSON.stringify(bundle).includes('reviewer_id'), false);

  const repeated = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches, outputs });
  assert.equal(repeated.candidate_source_audit_id, bundle.candidate_source_audit_id);

  const duplicateProposalOutputs = structuredClone(outputs);
  duplicateProposalOutputs[0].audit_proposals.push(structuredClone(duplicateProposalOutputs[0].audit_proposals[0]));
  const duplicateProposal = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot,
    batches, outputs: duplicateProposalOutputs });
  assert.ok(duplicateProposal.audit_proposals.filter(row => row.candidate_id === adjusted.candidate_id)
    .every(row => row.validation_errors.includes('SOURCE_AUDIT_PROPOSAL_DUPLICATE')));
  assert.equal(duplicateProposal.coverage.normalisation_state, 'PARTIAL');

  const missingReconstructionOutputs = structuredClone(outputs);
  missingReconstructionOutputs[0].audit_proposals[0].consideration_components = [];
  const missingReconstruction = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot,
    batches, outputs: missingReconstructionOutputs });
  assert.ok(missingReconstruction.audit_proposals[0].validation_errors
    .includes('SOURCE_AUDIT_RECONSTRUCTION_COMPONENTS_REQUIRED'));
  assert.equal(missingReconstruction.coverage.normalisation_state, 'PARTIAL');

  for (const field of ['attribution', 'temporal_wording']) {
    const emptyAttributionOutputs = structuredClone(outputs);
    const negative = emptyAttributionOutputs[0].findings[0].source_findings
      .find(row => row.kind === 'ATTRIBUTED_LATER_NEGATIVE');
    negative[field] = '   ';
    const emptyAttribution = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot,
      batches, outputs: emptyAttributionOutputs });
    assert.ok(emptyAttribution.field_support_assessments[0].validation_errors.includes('SOURCE_FINDING_INVALID'));
  }

  const forgedBatches = structuredClone(batches);
  forgedBatches[0].source_units[0].text = `${forgedBatches[0].source_units[0].text} forged`;
  assert.throws(() => buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot,
    batches: forgedBatches, outputs }), /SOURCE_AUDIT_BATCH_PLAN_MISMATCH/);

  const corruptEvidenceSnapshot = structuredClone(snapshot);
  corruptEvidenceSnapshot.candidates[0].evidence.end_byte += 1;
  remintSnapshot(corruptEvidenceSnapshot);
  assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: corruptEvidenceSnapshot,
    target_candidate_ids: corruptEvidenceSnapshot.candidates.map(row => row.candidate_id) }),
    /SOURCE_AUDIT_CANDIDATE_(?:EVIDENCE|IDENTITY)_INVALID/);

  const corruptSupportingSnapshot = structuredClone(snapshot);
  corruptSupportingSnapshot.candidates[0].supporting_evidence = [
    { ...corruptSupportingSnapshot.candidates[2].evidence, quotation_sha256: '0'.repeat(64) }
  ];
  corruptSupportingSnapshot.candidates[0].supporting_evidence_span_ids = [
    corruptSupportingSnapshot.candidates[2].evidence.evidence_span_id
  ];
  remintSnapshot(corruptSupportingSnapshot);
  assert.throws(() => planCandidateSourceAuditBatches({ analysis_snapshot: corruptSupportingSnapshot,
    target_candidate_ids: corruptSupportingSnapshot.candidates.map(row => row.candidate_id) }),
  /SOURCE_AUDIT_CANDIDATE_EVIDENCE_INVALID/);

  const doubleCountOutputs = structuredClone(outputs);
  doubleCountOutputs[0].audit_proposals[0].consideration_components.push({
    ...doubleCountOutputs[0].audit_proposals[0].consideration_components[0],
    component_key: 'cash-funding-counted-again'
  });
  const doubleCount = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches, outputs: doubleCountOutputs });
  assert.deepEqual(doubleCount.audit_proposals[0].validation_errors, ['CONSIDERATION_COMPONENT_INVALID']);
  assert.ok(projectCandidateSourceAuditIssues(doubleCount).candidate_issues
    .find(row => row.candidate_id === adjusted.candidate_id).issue_codes.includes('PROPOSAL_COMPOSITION_INCOMPLETE'));

  const missingRequiredValueOutputs = structuredClone(outputs);
  delete missingRequiredValueOutputs[0].audit_proposals[0].proposed_value.bidder;
  missingRequiredValueOutputs[0].audit_proposals[0].field_support = missingRequiredValueOutputs[0]
    .audit_proposals[0].field_support.filter(row => row.json_pointer !== '/bidder');
  const missingRequiredValue = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot,
    batches, outputs: missingRequiredValueOutputs });
  assert.deepEqual(missingRequiredValue.audit_proposals[0].validation_errors, ['SOURCE_AUDIT_PROPOSAL_VALUE_INVALID']);
  assert.ok(projectCandidateSourceAuditIssues(missingRequiredValue).candidate_issues
    .find(row => row.candidate_id === adjusted.candidate_id).issue_codes.includes('SOURCE_AUDIT_PROPOSAL_INVALID'));

  const arrayValueOutputs = structuredClone(outputs);
  arrayValueOutputs[0].audit_proposals[0].proposed_value = [];
  arrayValueOutputs[0].audit_proposals[0].field_support = [];
  const arrayValue = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches, outputs: arrayValueOutputs });
  assert.ok(arrayValue.audit_proposals[0].validation_errors.includes('SOURCE_AUDIT_PROPOSAL_VALUE_INVALID'));

  const selfContainedInvalidOutputs = structuredClone(outputs);
  selfContainedInvalidOutputs[0].audit_proposals.push({
    proposal_kind: 'NORMALISED_CANDIDATE_VALUE', candidate_id: willingness.candidate_id,
    proposed_value: { target: 'Metsera' }, field_support: [], consideration_components: []
  });
  const selfContainedInvalid = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot,
    batches, outputs: selfContainedInvalidOutputs });
  assert.ok(projectCandidateSourceAuditIssues(selfContainedInvalid).candidate_issues
    .find(row => row.candidate_id === willingness.candidate_id).issue_codes.includes('SOURCE_AUDIT_PROPOSAL_INVALID'));

  const nonBidInvalidOutputs = structuredClone(outputs);
  nonBidInvalidOutputs.find(output => output.findings.some(row => row.candidate_id === risk.candidate_id))
    .audit_proposals.push({
    proposal_kind: 'NORMALISED_CANDIDATE_VALUE', candidate_id: risk.candidate_id,
    proposed_value: risk.value,
    field_support: Object.keys(risk.value).map(field => ({ json_pointer: `/${field}`, origin: 'UNSUPPORTED', citations: [] })),
    consideration_components: []
  });
  const nonBidInvalid = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot,
    batches, outputs: nonBidInvalidOutputs });
  assert.ok(projectCandidateSourceAuditIssues(nonBidInvalid).candidate_issues
    .find(row => row.candidate_id === risk.candidate_id).issue_codes.includes('SOURCE_AUDIT_PROPOSAL_INVALID'));

  const dependentSnapshot = structuredClone(snapshot);
  dependentSnapshot.candidates.find(row => row.candidate_id === change.candidate_id).value.revised_bid_reference = {
    kind: 'CANDIDATE', candidate_id: adjusted.candidate_id, concept_id: 'bid.proposal',
    evidence_span_id: adjusted.evidence.evidence_span_id
  };
  const dependentChange = dependentSnapshot.candidates.find(row => row.candidate_id === change.candidate_id);
  const formerChangeId = dependentChange.candidate_id;
  dependentChange.candidate_id = contentId('candidate', {
    concept_id: dependentChange.concept_id, value: dependentChange.value,
    document_id: dependentChange.document_id, source_unit_id: dependentChange.source_unit_id,
    evidence: dependentChange.evidence, producer_model_run_id: dependentChange.producer_model_run_id,
    extraction_profile_id: dependentChange.extraction_profile_id,
    extraction_profile_version: dependentChange.extraction_profile_version,
    field_evidence: dependentChange.field_evidence
  });
  remintSnapshot(dependentSnapshot);
  const dependentBatches = planCandidateSourceAuditBatches({ analysis_snapshot: dependentSnapshot,
    target_candidate_ids: dependentSnapshot.candidates.map(row => row.candidate_id) });
  const dependentOutputs = structuredClone(missingRequiredValueOutputs);
  dependentOutputs.flatMap(output => output.findings)
    .filter(row => row.candidate_id === formerChangeId)
    .forEach(row => { row.candidate_id = dependentChange.candidate_id; });
  dependentOutputs.forEach((output, index) => { output.audit_batch_id = dependentBatches[index].audit_batch_id; });
  const dependent = buildCandidateSourceAuditBundle({ analysis_snapshot: dependentSnapshot,
    batches: dependentBatches, outputs: dependentOutputs });
  assert.ok(projectCandidateSourceAuditIssues(dependent).dependency_issues.some(row =>
    row.candidate_id === dependentChange.candidate_id && row.depends_on_candidate_id === adjusted.candidate_id));

  const unsupportedNormalisationOutputs = structuredClone(outputs);
  const considerationSupport = unsupportedNormalisationOutputs[0].audit_proposals[0].field_support
    .find(row => row.json_pointer === '/consideration');
  considerationSupport.origin = 'UNSUPPORTED';
  considerationSupport.citations = [];
  const unsupportedNormalisation = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot,
    batches, outputs: unsupportedNormalisationOutputs });
  assert.ok(projectCandidateSourceAuditIssues(unsupportedNormalisation).candidate_issues
    .find(row => row.candidate_id === adjusted.candidate_id).issue_codes.includes('SOURCE_AUDIT_PROPOSAL_INVALID'));

  const duplicateMeaningOutputs = structuredClone(outputs);
  duplicateMeaningOutputs[0].findings[0].source_findings.push(
    sourceFinding('PROPOSAL_BASIS', 'BIDDER_COMMUNICATION', 'source-unit:79', 'representatives of Party 1')
  );
  const duplicateMeaning = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot,
    batches, outputs: duplicateMeaningOutputs });
  const duplicateAssessment = duplicateMeaning.field_support_assessments
    .find(row => row.candidate_id === willingness.candidate_id);
  assert.ok(duplicateAssessment.validation_errors.includes('SOURCE_FINDING_SINGLETON_DUPLICATE'));
  assert.equal(duplicateAssessment.source_findings.some(row => row.kind === 'PROPOSAL_BASIS'), false);

  const wrongOrderOutputs = structuredClone(outputs);
  const later = wrongOrderOutputs[0].findings[0].source_findings.find(row => row.kind === 'ATTRIBUTED_LATER_NEGATIVE');
  later.citations = [citation('source-unit:79', 'would only be willing to transact')];
  const wrongOrder = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches, outputs: wrongOrderOutputs });
  assert.ok(projectCandidateSourceAuditIssues(wrongOrder).candidate_issues
    .find(row => row.candidate_id === willingness.candidate_id).issue_codes.includes('SOURCE_AUDIT_FINDING_INVALID'));

  const unknownSourceOutputs = structuredClone(outputs);
  const affected = unknownSourceOutputs[0].findings[2];
  const support = affected.field_support.find(row => row.json_pointer === '/consideration');
  support.origin = 'MULTI_UNIT_COMPOSITION';
  support.citations.push(citation('source-unit:81',
    'Party 1 would pay Metsera $50.00 in cash per share of Metsera common stock'));
  support.citations[1].source_unit_id = 'source-unit:truncated';
  const unknownSource = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot,
    batches, outputs: unknownSourceOutputs });
  const invalidAssessment = unknownSource.field_support_assessments
    .find(row => row.candidate_id === adjusted.candidate_id);
  assert.ok(invalidAssessment.validation_errors.includes('SOURCE_AUDIT_CITATION_OUTSIDE_BATCH'));
  assert.equal(invalidAssessment.field_support.some(row => row.json_pointer === '/consideration'), false);
  assert.ok(projectCandidateSourceAuditIssues(unknownSource).candidate_issues
    .find(row => row.candidate_id === adjusted.candidate_id).issue_codes.includes('SOURCE_AUDIT_FINDING_INVALID'));
});

test('invalid or incomplete evidence affects only its candidate and a genuine self-contained bid remains clear', () => {
  const text = 'On June 2, 2025, Pfizer sent to Metsera a non-binding proposal (the “June 2 Pfizer Proposal”) to acquire Metsera for $30.00 per share of Metsera common stock in cash.';
  const source = { source_unit_id: 'source-unit:genuine', document_id: 'document:metsera', start_byte: 500,
    end_byte: 500 + Buffer.byteLength(text, 'utf8'), text, text_sha256: sha256(text) };
  const makeCandidate = (id, conceptId, value) => {
    const identity = { concept_id: conceptId, source_unit_id: source.source_unit_id,
      document_id: source.document_id, value,
      evidence: (() => {
      const body = { source_unit_id: source.source_unit_id, document_id: source.document_id,
        start_byte: source.start_byte, end_byte: source.end_byte, quotation: text,
        quotation_sha256: sha256(text), verification_state: 'EXACT_UNIQUE_MATCH' };
        return { evidence_span_id: contentId('evidence-span', body), ...body };
      })(), producer_model_run_id: `model-run:${id}`,
      extraction_profile_id: 'storylines-process-extraction', extraction_profile_version: '1.0.0',
      field_evidence: Object.fromEntries(Object.keys(value).map(key => [key,
        { origin: 'CURRENT_EVIDENCE', evidence_span_ids: [] }])) };
    return { candidate_id: contentId('candidate', identity), ...identity,
      supporting_evidence: [], supporting_evidence_span_ids: [] };
  };
  const proposal = makeCandidate('genuine', 'bid.proposal', {
    bidder: 'Pfizer', target: 'Metsera', proposal_date: '2025-06-02',
    consideration: '$30.00 per share in cash', proposal_label: 'June 2 Pfizer Proposal'
  });
  const list = makeCandidate('list', 'process.observation', { parties: ['Pfizer', 'Metsera'] });
  const snapshot = identifiedSnapshot({
    section_manifest: { section_manifest_id: 'section-manifest:genuine-control',
      units: [{ ...source, text: undefined, sequence_index: 0 }] },
    source_units: [source], candidates: [proposal, list]
  });
  delete snapshot.section_manifest.units[0].text;
  const batches = planCandidateSourceAuditBatches({ analysis_snapshot: snapshot,
    target_candidate_ids: snapshot.candidates.map(row => row.candidate_id) });
  const output = {
    audit_batch_id: batches[0].audit_batch_id,
    findings: [{
      candidate_id: proposal.candidate_id,
      field_support: fieldSupport(proposal),
      source_findings: [
        sourceFinding('PROPOSAL_BASIS', 'BIDDER_COMMUNICATION', source.source_unit_id, 'Pfizer sent to Metsera a non-binding proposal'),
        sourceFinding('DOCUMENT_ORIGIN', 'BIDDER_SIDE', source.source_unit_id, 'Pfizer sent to Metsera'),
        sourceFinding('COMMUNICATION_FORM', 'CONCRETE_PROPOSAL', source.source_unit_id, 'a non-binding proposal'),
        sourceFinding('COMPOSITION', 'SELF_CONTAINED', source.source_unit_id, 'to acquire Metsera for $30.00 per share of Metsera common stock in cash')
      ]
    }, {
      candidate_id: list.candidate_id,
      field_support: [{ json_pointer: '/parties/0', origin: 'CANDIDATE_QUOTATION',
        citations: [citation(source.source_unit_id, `${text} altered`)] }],
      source_findings: [sourceFinding('PROPOSAL_BASIS', 'BIDDER_COMMUNICATION', source.source_unit_id,
        'Pfizer sent to Metsera a non-binding proposal')]
    }],
    audit_proposals: []
  };

  const bundle = buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches, outputs: [output] });
  const projection = projectCandidateSourceAuditIssues(bundle);
  assert.equal(bundle.coverage.state, 'PARTIAL');
  assert.equal(bundle.candidates.length, 2);
  assert.equal(projection.candidate_issues.some(row => row.candidate_id === proposal.candidate_id), false);
  assert.deepEqual(projection.candidate_issues.find(row => row.candidate_id === list.candidate_id).issue_codes,
    ['FIELD_SUPPORT_INCOMPLETE', 'SOURCE_AUDIT_FINDING_INVALID']);
  const listAssessment = bundle.field_support_assessments.find(row => row.candidate_id === list.candidate_id);
  assert.deepEqual(listAssessment.source_findings, []);
  assert.ok(listAssessment.validation_errors.includes('SOURCE_FINDINGS_NOT_APPLICABLE'));

  const forbidden = structuredClone(output);
  forbidden.reviewer_id = 'manager';
  assert.throws(() => buildCandidateSourceAuditBundle({ analysis_snapshot: snapshot, batches, outputs: [forbidden] }),
    /SOURCE_AUDIT_REVIEW_STATE_FORBIDDEN/);
});
