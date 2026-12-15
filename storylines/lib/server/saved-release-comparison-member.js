'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { contentId } = require('../storylines/phase0-analysis');
const { loadLocalSourceBundle, BUNDLE_FILENAME } = require('../storylines/local-source-bundle');
const { prepareGroundedNarrativeInput } = require('../storylines/grounded-narrative-input');
const { createSavedStorylineReadScopeReader } = require('./storyline-read-scope');
const { projectOrdinaryChronologicalAccount } = require('../client/ordinary-chronological-account');
const { projectReadingRecord } = require('../storylines/ordinary-reading-presentation');
const { savedComparisonHref } = require('../storylines/ordinary-analysis-comparison-public');

const SCHEMA = 'storylines-saved-release-comparison-member/1.0.0';
const MAX_BYTES = 64 * 1024 * 1024;
const BINDING_FIELDS = ['workspace_sha256', 'source_bundle_sha256', 'source_bundle_id',
  'analysis_run_id', 'analysis_snapshot_id', 'transaction_id', 'storyline_release_id',
  'background_section_id'];

function fail(code) { throw new Error(`SAVED_RELEASE_COMPARISON_${code}`); }
function exactKeys(value, fields) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value))
    && Reflect.ownKeys(value).length === fields.length
    && fields.every(key => Object.hasOwn(value, key)
      && Object.getOwnPropertyDescriptor(value, key).enumerable
      && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'));
}
function hash(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function readPinned(file, expected) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > MAX_BYTES) {
    fail('FILE_INVALID');
  }
  const bytes = fs.readFileSync(file);
  if (bytes.length !== stat.size || hash(bytes) !== expected) fail('FILE_CHANGED');
  return bytes;
}
function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

// The binding is trusted server configuration, never a browser-supplied file hash.
async function prepareSavedReleaseComparisonMember(options) {
  if (typeof window !== 'undefined') fail('SERVER_ONLY');
  if (!exactKeys(options, ['directory', 'workspace_file', 'binding', 'scope_key', 'label'])
    || typeof options.directory !== 'string' || !path.isAbsolute(options.directory)
    || typeof options.workspace_file !== 'string' || !path.isAbsolute(options.workspace_file)
    || typeof options.scope_key !== 'string'
    || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(options.scope_key)
    || typeof options.label !== 'string' || options.label.trim() !== options.label
    || !options.label || options.label.length > 160 || /[\u0000-\u001f\u007f]/.test(options.label)
    || !exactKeys(options.binding, BINDING_FIELDS)) fail('CONFIG_INVALID');
  const config = { ...options, binding: { ...options.binding } };
  const binding = config.binding;
  for (const key of ['workspace_sha256', 'source_bundle_sha256', 'transaction_id']) {
    if (typeof binding[key] !== 'string' || !/^[a-f0-9]{64}$/.test(binding[key])) fail('CONFIG_INVALID');
  }
  for (const [field, prefix] of Object.entries({ source_bundle_id: 'local-source-bundle',
    analysis_run_id: 'analysis-run', analysis_snapshot_id: 'analysis-snapshot',
    storyline_release_id: 'storyline-release', background_section_id: 'background-section' })) {
    if (typeof binding[field] !== 'string'
      || !new RegExp(`^${prefix}:[a-f0-9]{64}$`).test(binding[field])) fail('CONFIG_INVALID');
  }
  const sourceFile = path.join(config.directory, BUNDLE_FILENAME);
  const workspace = JSON.parse(readPinned(config.workspace_file, binding.workspace_sha256));
  readPinned(sourceFile, binding.source_bundle_sha256);
  const loaded = loadLocalSourceBundle({ directory: config.directory });
  const snapshot = workspace.state?.analysis_snapshot;
  const section = loaded.bundle.ordered_section;
  if (workspace.analysis_snapshot_id !== binding.analysis_snapshot_id
    || snapshot?.analysis_snapshot_id !== binding.analysis_snapshot_id
    || snapshot.analysis_run_id !== binding.analysis_run_id
    || snapshot.transaction_id !== binding.transaction_id
    || loaded.bundle.transaction_id !== binding.transaction_id
    || loaded.bundle.bundle_id !== binding.source_bundle_id
    || snapshot.admission_set_id !== loaded.bundle.admission_set_id
    || section?.section_id !== binding.background_section_id) fail('BINDING_MISMATCH');

  const reader = createSavedStorylineReadScopeReader({ directory: config.directory,
    reviewStore: { async readByStorylineReleaseId(id) {
      return id === binding.storyline_release_id ? structuredClone(workspace) : null;
    } } });
  const input = await prepareGroundedNarrativeInput({ reader,
    storyline_release_id: binding.storyline_release_id });
  if (input.analysis_snapshot_id !== binding.analysis_snapshot_id
    || input.transaction_id !== binding.transaction_id) fail('BINDING_MISMATCH');
  const evidence = new Map(input.evidence.map(row => [row.evidence_span_id, row]));
  const withinBackground = fact => fact.evidence_span_ids.every(id => {
    const row = evidence.get(id);
    return row && row.document_id === section.document_id
      && row.start_byte >= section.start_byte && row.end_byte <= section.end_byte;
  });
  const facts = input.facts.filter(withinBackground);
  if (!facts.length) fail('NO_ELIGIBLE_BACKGROUND_FACTS');
  const cited = new Set(facts.flatMap(row => row.evidence_span_ids));
  const body = { schema: SCHEMA, member_kind: 'SAVED_RELEASE',
    scope_key: config.scope_key, label: config.label, binding,
    read_scope: { storyline_release_id: binding.storyline_release_id },
    eligible_positive_fact_ids: facts.map(row => row.revision_id), facts,
    evidence: input.evidence.filter(row => cited.has(row.evidence_span_id)),
    background_scope: { section_id: section.section_id, document_id: section.document_id,
      start_byte: section.start_byte, end_byte: section.end_byte,
      excluded_positive_fact_ids: input.facts.filter(row => !withinBackground(row))
        .map(row => row.revision_id), whole_filing_complete: false },
    limitations: input.limitations, state: 'PREPARED_MEMBER_ONLY',
    acceptance_changed: false, publication: false };
  readPinned(config.workspace_file, binding.workspace_sha256);
  readPinned(sourceFile, binding.source_bundle_sha256);
  return freeze({ ...body, member_id: contentId('saved-release-comparison-member', body) });
}

function projectSavedReleaseComparisonMember(member) {
  const { member_id, ...body } = member;
  if (body.schema !== SCHEMA || body.member_kind !== 'SAVED_RELEASE'
    || member_id !== contentId('saved-release-comparison-member', body)) fail('MEMBER_INVALID');
  const release = { scope_key: member.scope_key, label: member.label,
    member_kind: 'SAVED_RELEASE', saved_release_member_id: member_id,
    transaction_id: member.binding.transaction_id,
    analysis_snapshot_id: member.binding.analysis_snapshot_id,
    storyline_release_id: member.binding.storyline_release_id };
  const account = projectOrdinaryChronologicalAccount({
    schema: 'storylines-read-scope/1.0.0', scope_kind: 'STORYLINE_RELEASE',
    read_scope: member.read_scope, status: 'ready', proposals: [], facts: member.facts,
    transaction_id: release.transaction_id, analysis_snapshot_id: release.analysis_snapshot_id,
    execution_coverage: member.limitations.execution_coverage,
    trust: { source_scope: member.limitations.source_scope } });
  const evidence = new Map(member.evidence.map(row => [row.evidence_span_id, row]));
  const facts = [...account.dated_occurrences, ...account.uncertain_occurrences]
    .flatMap(event => event.records.map(record => {
      const display = projectReadingRecord(record);
      return { record_id: record.record_id, occurrence_id: event.occurrence_id,
        concept_id: record.concept_id, date_state: event.timing.state,
        date: event.timing.label || null, heading: display.heading, lead: display.lead,
        details: display.bullets, event_href: savedComparisonHref(release, event.occurrence_id),
        source_links: record.evidence_span_ids.map(id => ({ evidence_span_id: id,
          evidence: evidence.get(id),
          href: savedComparisonHref(release, event.occurrence_id, record.record_id, id) })) };
    }));
  return freeze({ ...release, release_coverage: { status: account.coverage.status,
    source_gaps_present: account.coverage.source_gaps_present,
    qualification: account.coverage.qualification }, facts });
}

module.exports = { SCHEMA, prepareSavedReleaseComparisonMember, projectSavedReleaseComparisonMember };
