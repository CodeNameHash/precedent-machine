'use strict';

const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { contentId } = require('../storylines/phase0-analysis');
const { selectOrdinaryChronologicalAccountPage }
  = require('./ordinary-chronological-account-pages');

const SCHEMA = 'storylines-reading-meeting-anchors/1.1.0';
const ID = /^[a-z][a-z0-9-]*:[a-f0-9]{64}$/;
const MEETING_REFERENCE_MARKER = ':UNAVAILABLE_REFERENCE:meeting.occurrence:';

function fail() { throw new Error('ORDINARY_READING_MEETING_ANCHORS_INPUT_INVALID'); }
function plainObject(value) { return value && typeof value === 'object' && !Array.isArray(value); }
function completeDate(value) {
  if (typeof value !== 'string') return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];
  const named = new RegExp(`^(${monthNames.join('|')}) ([1-9]|[12]\\d|3[01]), (\\d{4})$`).exec(value);
  const year = Number(iso?.[1] || named?.[3]);
  const month = iso ? Number(iso[2]) : monthNames.indexOf(named?.[1]) + 1;
  const day = Number(iso?.[3] || named?.[2]);
  if (!year || !month || !day) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1
    || date.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`
    + `-${String(day).padStart(2, '0')}`;
}
function exactEvidence(candidate, unit) {
  const evidence = candidate?.evidence;
  if (!plainObject(unit) || !plainObject(evidence)
    || evidence.verification_state !== 'EXACT_UNIQUE_MATCH'
    || !ID.test(evidence.evidence_span_id || '')
    || evidence.document_id !== candidate.document_id
    || evidence.source_unit_id !== candidate.source_unit_id
    || unit.document_id !== candidate.document_id
    || !Number.isSafeInteger(unit.start_byte) || !Number.isSafeInteger(unit.end_byte)
    || !Number.isSafeInteger(evidence.start_byte) || !Number.isSafeInteger(evidence.end_byte)
    || evidence.start_byte < unit.start_byte || evidence.end_byte > unit.end_byte
    || evidence.end_byte <= evidence.start_byte || typeof unit.text !== 'string'
    || typeof unit.text_sha256 !== 'string'
    || createHash('sha256').update(unit.text).digest('hex') !== unit.text_sha256
    || Buffer.byteLength(unit.text, 'utf8') !== unit.end_byte - unit.start_byte
    || typeof evidence.quotation !== 'string'
    || createHash('sha256').update(evidence.quotation).digest('hex')
      !== evidence.quotation_sha256) return false;
  const { evidence_span_id: omitted, ...body } = evidence;
  if (evidence.evidence_span_id !== contentId('evidence-span', body)) return false;
  const relativeStart = evidence.start_byte - unit.start_byte;
  const relativeEnd = evidence.end_byte - unit.start_byte;
  return Buffer.from(unit.text, 'utf8').subarray(relativeStart, relativeEnd).toString('utf8')
    === evidence.quotation;
}
function explicitMeetingPhrase(value) {
  return /\b(?:at|during)\s+(?:the\s+)?(?:board\s+)?meeting\b/i
    .test(value?.relative_time || '');
}
function outsideMeetingPhrase(value) {
  return /\b(?:before|after|following)\s+(?:the|that|this)?\s*(?:(?:(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+(?:[1-9]|[12]\d|3[01]),\s+\d{4}|\d{4}-\d{2}-\d{2})\s+)?(?:board\s+)?meeting\b/i
    .test(value?.relative_time || '');
}
function recordsByCandidate(account) {
  if (account?.scope_kind !== 'ANALYSIS_RUN') fail();
  const occurrences = [...(account.dated_occurrences || []), ...(account.uncertain_occurrences || [])];
  if (occurrences.length !== account.occurrence_count) fail();
  const result = new Map();
  for (const occurrence of occurrences) {
    if (!ID.test(occurrence?.occurrence_id || '') || !Array.isArray(occurrence.records)) fail();
    for (const record of occurrence.records) {
      if (record?.record_kind !== 'DRAFT_PROPOSAL' || !ID.test(record.record_id || '')
        || record.occurrence_id !== occurrence.occurrence_id || result.has(record.record_id)) fail();
      result.set(record.record_id, { occurrence, record });
    }
  }
  if (result.size !== account.record_count) fail();
  return result;
}
function baseRevisionByCandidate(snapshot) {
  const result = new Map();
  for (const revision of snapshot.revisions) {
    if (!plainObject(revision) || !ID.test(revision.revision_id || '')
      || !ID.test(revision.candidate_id || '') || !ID.test(revision.occurrence_id || '')) fail();
    if (!Object.hasOwn(revision, 'prior_revision_id')
      && !Object.hasOwn(revision, 'prior_revision_ids')) {
      if (result.has(revision.candidate_id)) fail();
      result.set(revision.candidate_id, revision);
    }
  }
  return result;
}
function referencesToMeeting(value, meeting) {
  if (!value || typeof value !== 'object') return false;
  if (!Array.isArray(value) && value.kind === 'SOURCE_ANCHOR'
    && value.concept_id === 'meeting.occurrence'
    && value.document_id === meeting.document_id
    && value.source_unit_id === meeting.source_unit_id
    && value.evidence_span_id === meeting.evidence.evidence_span_id) return true;
  if (!Array.isArray(value) && value.kind === 'CANDIDATE'
    && value.concept_id === 'meeting.occurrence'
    && value.candidate_id === meeting.candidate_id
    && value.evidence_span_id === meeting.evidence.evidence_span_id) return true;
  return Object.values(value).some(child => referencesToMeeting(child, meeting));
}
function matchingUnresolvedReferences(snapshot, child, meeting) {
  return snapshot.unresolved_references.filter(reference => {
    if (!plainObject(reference) || !ID.test(reference.unresolved_reference_id || '')
      || reference.state !== 'UNRESOLVED'
      || reference.related_candidate_id !== child.candidate_id
      || reference.document_id !== child.document_id
      || reference.source_unit_id !== child.source_unit_id
      || reference.evidence_span_id !== child.evidence.evidence_span_id
      || !isDeepStrictEqual(reference.evidence, child.evidence)
      || typeof reference.reference_text !== 'string') return false;
    const marker = reference.reference_text.indexOf(MEETING_REFERENCE_MARKER);
    if (marker < 1) return false;
    const quotation = reference.reference_text.slice(marker + MEETING_REFERENCE_MARKER.length);
    return quotation.length > 0 && meeting.evidence.quotation.includes(quotation);
  });
}
function sameEvidence(left, right) {
  return left.document_id === right.document_id && left.source_unit_id === right.source_unit_id
    && left.evidence.evidence_span_id === right.evidence.evidence_span_id
    && isDeepStrictEqual(left.evidence, right.evidence);
}
function normalText(value) {
  return typeof value === 'string' ? value.toLocaleLowerCase('en-US')
    .replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim() : null;
}
function contactPurpose(candidate) {
  const subject = normalText(candidate.value?.subject);
  const actor = normalText(candidate.value?.actors?.[1]);
  return subject && actor && subject.startsWith(actor)
    ? subject.slice(actor.length).trim() : null;
}
function exactProposalCalculation(proposal, calculation) {
  const value = calculation.value;
  const references = value?.related_event_references;
  if (value?.calculation_kind !== 'CONSIDERATION' || value.result_origin !== 'SOURCE_REPORTED'
    || value.result_unit !== 'MONEY' || value.result_currency !== 'USD'
    || value.result_basis !== 'PER_SHARE' || !/^\d+(?:\.\d+)?$/.test(value.result_amount || '')
    || !Array.isArray(references) || references.length !== 1) return false;
  const reference = references[0];
  if (!plainObject(reference)
    || Object.keys(reference).sort().join(',')
      !== 'concept_id,document_id,evidence_span_id,kind,source_unit_id'
    || reference.kind !== 'SOURCE_ANCHOR' || reference.concept_id !== 'bid.proposal'
    || reference.document_id !== proposal.document_id
    || reference.source_unit_id !== proposal.source_unit_id
    || reference.evidence_span_id !== proposal.evidence.evidence_span_id) return false;
  const amount = value.result_amount.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const amountPerShare = new RegExp(`\\$${amount}\\s+per\\s+share`, 'i');
  return amountPerShare.test(calculation.evidence.quotation)
    && amountPerShare.test(proposal.value?.consideration || '');
}

function deriveOrdinaryReadingMeetingAnchors({ account, snapshot } = {}) {
  if (!plainObject(account) || !plainObject(snapshot)
    || account.analysis_snapshot_id !== snapshot.analysis_snapshot_id
    || !ID.test(snapshot.analysis_snapshot_id || '')
    || account.read_scope?.analysis_run_id !== snapshot.analysis_run_id
    || account.transaction_id !== snapshot.transaction_id
    || !Array.isArray(snapshot.candidates) || !Array.isArray(snapshot.revisions)
    || !Array.isArray(snapshot.occurrences) || !Array.isArray(snapshot.source_units)
    || !Array.isArray(snapshot.unresolved_references)) fail();
  const accountPage = selectOrdinaryChronologicalAccountPage(account);
  const accountRecords = recordsByCandidate(account);
  const baseRevisions = baseRevisionByCandidate(snapshot);
  const units = new Map();
  for (const unit of snapshot.source_units) {
    if (!ID.test(unit?.source_unit_id || '') || units.has(unit.source_unit_id)) fail();
    units.set(unit.source_unit_id, unit);
  }
  const candidates = new Map();
  for (const candidate of snapshot.candidates) {
    if (!ID.test(candidate?.candidate_id || '') || candidates.has(candidate.candidate_id)) fail();
    candidates.set(candidate.candidate_id, candidate);
  }
  const snapshotOccurrences = new Map();
  for (const occurrence of snapshot.occurrences) {
    if (!ID.test(occurrence?.occurrence_id || '')) fail();
    const prior = snapshotOccurrences.get(occurrence.occurrence_id);
    if (prior && !isDeepStrictEqual(prior, occurrence)) fail();
    snapshotOccurrences.set(occurrence.occurrence_id, occurrence);
  }
  function bound(candidate) {
    const revision = baseRevisions.get(candidate.candidate_id);
    const selected = accountRecords.get(candidate.candidate_id);
    const occurrence = revision && snapshotOccurrences.get(revision.occurrence_id);
    const record = selected?.record;
    return revision && selected && record && occurrence
      && record.selected_revision_id === revision.revision_id
      && record.occurrence_id === revision.occurrence_id
      && selected.occurrence.occurrence_id === revision.occurrence_id
      && record.concept_id === candidate.concept_id
      && revision.evidence_span_id === candidate.evidence?.evidence_span_id
      && isDeepStrictEqual(revision.proposed_value, candidate.value)
      && isDeepStrictEqual(record.value, revision.proposed_value)
      && Array.isArray(record.evidence_span_ids)
      && record.evidence_span_ids.includes(candidate.evidence?.evidence_span_id)
      && occurrence.concept_id === candidate.concept_id
      && occurrence.document_id === candidate.document_id
      && occurrence.source_unit_id === candidate.source_unit_id
      ? { revision, record, occurrence, accountOccurrence: selected.occurrence } : null;
  }
  function eventDate(candidate) {
    const timing = bound(candidate)?.accountOccurrence?.timing;
    return timing?.state === 'EXACT_DATE' ? completeDate(timing.sort_key) : null;
  }
  const validCandidates = [...candidates.values()].filter(candidate => bound(candidate)
    && exactEvidence(candidate, units.get(candidate.source_unit_id)));
  const meetings = validCandidates.filter(candidate => candidate.concept_id
    === 'meeting.occurrence' && completeDate(candidate.value?.meeting_date) === eventDate(candidate));
  const anchors = [];
  for (const childCandidate of validCandidates.filter(candidate => candidate.concept_id
    !== 'meeting.occurrence')) {
    if (outsideMeetingPhrase(childCandidate.value)) continue;
    const child = bound(childCandidate);
    const childDate = eventDate(childCandidate);
    const possible = meetings.filter(meeting => meeting.document_id === childCandidate.document_id
      && meeting.source_unit_id === childCandidate.source_unit_id
      && (childDate === null || eventDate(meeting) === childDate))
      .map(meeting => ({ meeting,
        unresolved: matchingUnresolvedReferences(snapshot, childCandidate, meeting),
        sourceReference: referencesToMeeting(childCandidate.value, meeting),
        relativeTime: explicitMeetingPhrase(childCandidate.value) }))
      .filter(match => match.unresolved.length <= 1 && (match.unresolved.length === 1
        || match.sourceReference || match.relativeTime));
    if (possible.length !== 1) continue;
    const selected = possible[0];
    const parent = bound(selected.meeting);
    if (!parent || parent.record.occurrence_id === child.record.occurrence_id) continue;
    const basis = selected.sourceReference ? 'EXPLICIT_SOURCE_MEETING_REFERENCE'
      : selected.unresolved.length === 1 ? 'EXPLICIT_UNRESOLVED_MEETING_REFERENCE'
        : 'EXPLICIT_MEETING_RELATIVE_TIME';
    anchors.push({ child_occurrence_id: child.record.occurrence_id,
      meeting_occurrence_id: parent.record.occurrence_id,
      child_candidate_id: childCandidate.candidate_id,
      meeting_candidate_id: selected.meeting.candidate_id,
      document_id: childCandidate.document_id, source_unit_id: childCandidate.source_unit_id,
      child_evidence_span_id: childCandidate.evidence.evidence_span_id,
      meeting_evidence_span_id: selected.meeting.evidence.evidence_span_id,
      basis, unresolved_reference_id: basis === 'EXPLICIT_UNRESOLVED_MEETING_REFERENCE'
        ? selected.unresolved[0].unresolved_reference_id : null });
  }
  anchors.sort((left, right) => left.child_occurrence_id.localeCompare(right.child_occurrence_id));

  const sourceLinks = [];
  const linkedChildren = new Set();
  function addSourceLink(anchorCandidate, childCandidate, basis) {
    const anchor = bound(anchorCandidate); const child = bound(childCandidate);
    if (!anchor || !child || anchor.record.occurrence_id === child.record.occurrence_id
      || linkedChildren.has(child.record.occurrence_id)) return;
    linkedChildren.add(child.record.occurrence_id);
    sourceLinks.push({ anchor_occurrence_id: anchor.record.occurrence_id,
      child_occurrence_id: child.record.occurrence_id,
      anchor_candidate_id: anchorCandidate.candidate_id,
      child_candidate_id: childCandidate.candidate_id,
      anchor_concept_id: anchorCandidate.concept_id,
      child_concept_id: childCandidate.concept_id,
      document_id: childCandidate.document_id, source_unit_id: childCandidate.source_unit_id,
      anchor_evidence_span_id: anchorCandidate.evidence.evidence_span_id,
      child_evidence_span_id: childCandidate.evidence.evidence_span_id, basis });
  }
  const evidenceGroups = new Map();
  for (const candidate of validCandidates) {
    const key = `${candidate.document_id}\0${candidate.source_unit_id}\0${candidate.evidence.evidence_span_id}`;
    if (!evidenceGroups.has(key)) evidenceGroups.set(key, []);
    evidenceGroups.get(key).push(candidate);
  }
  for (const group of evidenceGroups.values()) {
    if (!group.every(candidate => sameEvidence(group[0], candidate))) fail();
    const contacts = group.filter(candidate => candidate.concept_id === 'contact.event');
    const purposes = contacts.map(contactPurpose);
    const contactDate = contacts.length ? eventDate(contacts[0]) : null;
    if (contacts.length >= 2 && contactDate
      && /\bdiscussions with each of\b/i.test(group[0].evidence.quotation)
      && contacts.every(candidate => Array.isArray(candidate.value?.actors)
        && candidate.value.actors.length === 2
        && candidate.value.actors[0] === contacts[0].value.actors[0]
        && candidate.value.contact_form === contacts[0].value.contact_form
        && isDeepStrictEqual(candidate.value.conditions, contacts[0].value.conditions)
        && eventDate(candidate) === contactDate
        && group[0].evidence.quotation.includes(candidate.value.actors[1]))
      && purposes[0] && purposes.every(purpose => purpose === purposes[0])
      && new Set(contacts.map(candidate => candidate.value.actors[1])).size === contacts.length) {
      const ordered = contacts.slice().sort((left, right) =>
        left.candidate_id.localeCompare(right.candidate_id));
      for (const child of ordered.slice(1)) {
        addSourceLink(ordered[0], child, 'EXPLICIT_EACH_OF_CONTACT_LIST');
      }
    }
    const contact = contacts.length === 1 ? contacts[0] : null;
    const negotiations = group.filter(candidate => candidate.concept_id === 'negotiation.event');
    if (contact && negotiations.length === 1) {
      const negotiation = negotiations[0];
      const subject = normalText(contact.value?.subject);
      const position = normalText(negotiation.value?.disclosed_position);
      const owner = normalText(negotiation.value?.position_owner);
      const positionTail = owner && position?.startsWith(`${owner} was `)
        ? position.slice(`${owner} was `.length) : null;
      const quotation = normalText(group[0].evidence.quotation);
      if (isDeepStrictEqual(contact.value?.actors, negotiation.value?.actors)
        && isDeepStrictEqual(contact.value?.conditions, negotiation.value?.conditions)
        && contactDate && eventDate(negotiation) === contactDate
        && positionTail && subject?.includes(positionTail)
        && quotation?.includes(positionTail)
        && quotation.includes(owner)) {
        addSourceLink(contact, negotiation, 'EXACT_CONTACT_NEGOTIATION_DUPLICATE');
      }
    }
    const proposals = group.filter(candidate => candidate.concept_id === 'bid.proposal');
    const calculations = group.filter(candidate =>
      candidate.concept_id === 'process.consideration_calculation');
    if (proposals.length === 1 && calculations.length === 1
      && exactProposalCalculation(proposals[0], calculations[0])) {
      addSourceLink(proposals[0], calculations[0],
        'EXACT_PROPOSAL_CONSIDERATION_CALCULATION');
    }
    const changes = group.filter(candidate => candidate.concept_id === 'bid.change');
    const proposedExclusivity = group.filter(candidate =>
      candidate.concept_id === 'exclusivity.proposed_term_change');
    if (proposals.length === 1 && changes.length === 1 && proposedExclusivity.length === 1) {
      const proposal = proposals[0]; const change = changes[0];
      const exclusivity = proposedExclusivity[0];
      const proposalDate = eventDate(proposal);
      if (proposalDate && proposalDate === eventDate(change)
        && proposalDate === eventDate(exclusivity)
        && proposal.value?.bidder === exclusivity.value?.proposer
        && proposal.value?.source_binding_characterisation === 'non-binding proposal'
        && exclusivity.value?.change_type === 'SHORTEN'
        && typeof exclusivity.value?.proposed_scheduled_end_at === 'string'
        && /\brevised non-binding proposal\b/i.test(proposal.evidence.quotation)
        && /\bshortened exclusivity period\b/i.test(proposal.evidence.quotation)) {
        addSourceLink(proposal, change, 'EXACT_REVISED_PROPOSAL_RECORD');
        addSourceLink(proposal, exclusivity, 'EXPLICIT_PROPOSAL_EXCLUSIVITY_TERM');
      }
    }
  }
  sourceLinks.sort((left, right) => left.child_occurrence_id.localeCompare(
    right.child_occurrence_id));
  return { schema: SCHEMA,
    ordinary_chronological_account_id: accountPage.ordinary_chronological_account_id,
    analysis_snapshot_id: snapshot.analysis_snapshot_id, anchors, source_links: sourceLinks };
}

module.exports = { deriveOrdinaryReadingMeetingAnchors, SCHEMA };
