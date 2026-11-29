'use strict';

const { PROPOSAL_RESPONSE_PROCESS_PROFILE, validateProposalResponseProcessValue,
  isProposalResponseProcessValueComplete } = require('./phase2-proposal-response-profile');

const AGGREGATE_PROCESS_CONTRACT_VERSION = 'storylines-process-extraction/2.5.0';
const CONCEPT = 'process.aggregate_activity';
const KINDS = ['CONTACTED', 'NDA', 'INFORMATION_AND_DISCUSSIONS', 'MANAGEMENT_PRESENTATION',
  'DILIGENCE', 'BID_SUBMITTED', 'OTHER'];
function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
const string = (required = true) => ({ type: 'string', required: true, nullable: !required,
  required_for_completeness: required });
const enumeration = values => ({ type: 'enum', required: true, nullable: false,
  required_for_completeness: true, values });
const profile = structuredClone(PROPOSAL_RESPONSE_PROCESS_PROFILE);
profile.version = '2.5.0';
profile.process_contract_version = AGGREGATE_PROCESS_CONTRACT_VERSION;
profile.concepts[CONCEPT] = {
  semantics: 'One source-reported collective process activity or stage cohort, not an individual event. Keep each disclosed stage and period separate. Count only the stated unit: parties are not agreements, contacts or bids. Preserve approximate and lower/upper-bound qualifiers. known_participants lists only explicitly named members, never an exhaustive inferred roster. Preserve restrictions and qualifications in conditions. Do not expand totals into individual events, invent dates or participants, or sum groups into unique bidders. Overlap across records is not established. Use null reported_count and UNKNOWN qualifier if no numeric count is disclosed. period is source wording, not an inferred date. This is summary-only information for Process and Search, never an individual Timeline event.',
  required_value_fields: ['activity_kind', 'activity_description', 'count_unit', 'count_qualifier'],
  value_schema: {
    activity_kind: enumeration(KINDS), activity_description: string(),
    reported_count: { type: 'nonnegative_integer', required: true, nullable: true, required_for_completeness: false },
    count_unit: enumeration(['PARTIES', 'AGREEMENTS', 'CONTACTS', 'PROPOSALS', 'OTHER']),
    count_qualifier: enumeration(['EXACT', 'APPROXIMATE', 'AT_LEAST', 'AT_MOST', 'UNKNOWN']),
    period: string(false),
    known_participants: { type: 'string_array', required: true, nullable: false, required_for_completeness: false },
    conditions: { type: 'string_array', required: true, nullable: false, required_for_completeness: false }
  }, completeness_rules: []
};
const AGGREGATE_PROCESS_PROFILE = freeze(profile);
function fail() { throw new Error('AGGREGATE_PROCESS_VALUE_INVALID'); }
function plain(value, seen = new Set(), depth = 0) {
  if (depth > 8) fail();
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (!value || typeof value !== 'object' || seen.has(value)) fail();
  const array = Array.isArray(value), proto = Object.getPrototypeOf(value);
  if (array ? proto !== Array.prototype : ![Object.prototype, null].includes(proto)) fail();
  if (array && (value.length > 100 || Reflect.ownKeys(value).length !== value.length + 1)) fail();
  if (array) for (let i = 0; i < value.length; i++) if (!Object.hasOwn(value, i)) fail();
  seen.add(value);
  for (const key of Reflect.ownKeys(value)) {
    if (array && key === 'length') continue;
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || !d.enumerable || !Object.hasOwn(d, 'value')) fail();
    plain(d.value, seen, depth + 1);
  }
  seen.delete(value);
}
const text = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 4000;
function validateAggregateProcessValue(conceptId, value) {
  if (conceptId !== CONCEPT) return validateProposalResponseProcessValue(conceptId, value);
  plain(value);
  const schema = profile.concepts[CONCEPT].value_schema;
  if (!value || Array.isArray(value) || Object.keys(value).sort().join('\0') !== Object.keys(schema).sort().join('\0')) fail();
  for (const field of ['activity_kind', 'count_unit', 'count_qualifier']) if (!schema[field].values.includes(value[field])) fail();
  if (!text(value.activity_description) || !(value.period === null || text(value.period))
    || !(value.reported_count === null || Number.isSafeInteger(value.reported_count) && value.reported_count >= 0)
    || (value.reported_count === null) !== (value.count_qualifier === 'UNKNOWN')) fail();
  for (const field of ['known_participants', 'conditions']) if (!Array.isArray(value[field])
    || value[field].some(item => !text(item)) || new Set(value[field]).size !== value[field].length) fail();
  if (value.count_unit === 'PARTIES' && ['EXACT', 'AT_MOST'].includes(value.count_qualifier)
    && value.known_participants.length > value.reported_count) fail();
  return structuredClone(value);
}
function isAggregateProcessValueComplete(conceptId, value) {
  if (conceptId !== CONCEPT) return isProposalResponseProcessValueComplete(conceptId, value);
  try { validateAggregateProcessValue(conceptId, value); return true; } catch { return false; }
}
module.exports = { CONCEPT, AGGREGATE_PROCESS_CONTRACT_VERSION, AGGREGATE_PROCESS_PROFILE,
  validateAggregateProcessValue, isAggregateProcessValueComplete };
