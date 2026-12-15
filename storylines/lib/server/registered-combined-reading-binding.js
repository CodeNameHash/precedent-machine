'use strict';

const { isDeepStrictEqual } = require('node:util');

const { contentId } = require('../storylines/phase0-analysis');

const REGISTRATION_SCHEMA = 'storylines-registered-combined-reading/1.0.0';
const BINDING_SCHEMA = 'storylines-registered-combined-reading-binding/1.0.0';
const ID = /^[a-z][a-z0-9-]*:[a-f0-9]{64}$/;
const REVISION = /^[a-f0-9]{64}$/;
const TRANSACTION = /^[a-f0-9]{64}$/;
const SAFE_KEY = /^[a-z0-9][a-z0-9._/-]{0,127}$/i;
const REGISTRATION_KEYS = ['schema', 'selection_kind', 'registration_key',
  'transaction_id', 'analysis_run_id', 'analysis_snapshot_id', 'source_bundle_id',
  'reading_revision', 'preview_id', 'source_account_id', 'fact_account_id',
  'event_account_id', 'source_index_id', 'layout_id'];
const SELECTION_KEYS = ['selection_kind', 'registration_key', 'transaction_id',
  'reading_revision'];

function fail(code) {
  throw new Error(`REGISTERED_COMBINED_READING_BINDING_${code}`);
}

function ownPlainData(value, seen = new Set()) {
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return true;
  if (!value || typeof value !== 'object' || seen.has(value)) return false;
  if (Array.isArray(value)) {
    const descriptors = Object.getOwnPropertyDescriptors(value);
    if (Reflect.ownKeys(value).some(key => key !== 'length'
      && (typeof key !== 'string' || !/^\d+$/.test(key)))
      || Object.keys(value).length !== value.length) return false;
    seen.add(value);
    const valid = Object.keys(value).every(key => Object.hasOwn(descriptors[key], 'value')
      && descriptors[key].enumerable && ownPlainData(descriptors[key].value, seen));
    seen.delete(value);
    return valid;
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) return false;
  seen.add(value);
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(value).length !== Object.keys(descriptors).length) return false;
  for (const descriptor of Object.values(descriptors)) {
    if (!Object.hasOwn(descriptor, 'value') || !descriptor.enumerable
      || !ownPlainData(descriptor.value, seen)) return false;
  }
  seen.delete(value);
  return true;
}

function exactKeys(value, keys) {
  return ownPlainData(value)
    && isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort());
}

function clone(value) {
  if (!ownPlainData(value)) fail('DATA_INVALID');
  return structuredClone(value);
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

function typedId(value, kind) {
  return ID.test(value || '') && value.startsWith(`${kind}:`);
}

function validateRegistrationBody(value) {
  if (!exactKeys(value, REGISTRATION_KEYS)
    || value.schema !== REGISTRATION_SCHEMA || value.selection_kind !== 'COMBINED_READING'
    || !SAFE_KEY.test(value.registration_key || '')
    || !TRANSACTION.test(value.transaction_id || '')
    || !typedId(value.analysis_run_id, 'analysis-run')
    || !typedId(value.analysis_snapshot_id, 'analysis-snapshot')
    || !typedId(value.source_bundle_id, 'local-source-bundle')
    || !REVISION.test(value.reading_revision || '')
    || !typedId(value.preview_id, 'combined-lawyer-reading-preview')
    || !typedId(value.source_account_id, 'ordinary-chronological-account')
    || !typedId(value.fact_account_id, 'combined-fact-account')
    || !typedId(value.event_account_id, 'combined-event-account')
    || !typedId(value.source_index_id, 'combined-lawyer-reading-source-index')
    || !typedId(value.layout_id, 'combined-lawyer-reading-layout')) fail('REGISTRATION_INVALID');
  return clone(value);
}

function createRegisteredCombinedReadingRegistration(input) {
  const body = validateRegistrationBody(input);
  return deepFreeze({ ...body,
    registration_id: contentId('registered-combined-reading', body) });
}

function validateRegistration(value) {
  if (!exactKeys(value, [...REGISTRATION_KEYS, 'registration_id'])) {
    fail('REGISTRATION_INVALID');
  }
  const body = Object.fromEntries(REGISTRATION_KEYS.map(key => [key, value[key]]));
  validateRegistrationBody(body);
  if (value.registration_id !== contentId('registered-combined-reading', body)) {
    fail('REGISTRATION_ID_MISMATCH');
  }
  return deepFreeze(clone(value));
}

function validateSelection(input) {
  if (!exactKeys(input, SELECTION_KEYS) || input.selection_kind !== 'COMBINED_READING'
    || !SAFE_KEY.test(input.registration_key || '')
    || !TRANSACTION.test(input.transaction_id || '')
    || !REVISION.test(input.reading_revision || '')) fail('SELECTION_INVALID');
  return clone(input);
}

function validatePreview(preview, registration) {
  if (!ownPlainData(preview) || preview.sourceMode !== 'shared'
    || preview.issues?.length || preview.revision !== registration.reading_revision
    || preview.previewId !== registration.preview_id
    || preview.sourceAccountId !== registration.source_account_id
    || preview.factAccountId !== registration.fact_account_id
    || preview.eventAccountId !== registration.event_account_id
    || preview.sourceIndexId !== registration.source_index_id
    || preview.layoutId !== registration.layout_id
    || !Array.isArray(preview.draft?.events)
    || !Array.isArray(preview.sourceUnits)) fail('PREVIEW_MISMATCH');
}

function backgroundRange(bundle) {
  if(bundle.ordered_section?.collection_version==null&&!Array.isArray(bundle.ordered_section?.ranges)){
    try{
      const verified=require('../storylines/local-source-bundle').createLocalSourceBundle({
        transactionId:bundle.transaction_id,admissionSetId:bundle.admission_set_id,
        packageDocument:bundle.package_document,sourceUnits:bundle.source_units,
        orderedSection:bundle.ordered_section,sourceGaps:bundle.source_gaps,
        governedSourceDescriptor:bundle.governed_source_descriptor});
      if(!isDeepStrictEqual(verified,bundle))fail('SOURCE_BUNDLE_MISMATCH');
      const section=bundle.ordered_section,bytes=Buffer.from(bundle.package_document.canonical_utf8_base64,'base64');
      return {document_id:section.document_id,range_key:'BACKGROUND',scope_role:'BACKGROUND',
        start_byte:section.start_byte,end_byte:section.end_byte,source_unit_ids:section.source_unit_ids,
        text_sha256:require('node:crypto').createHash('sha256').update(bytes.subarray(section.start_byte,section.end_byte)).digest('hex')};
    }catch{fail('SOURCE_BUNDLE_MISMATCH');}
  }
  const rows = bundle.ordered_section?.ranges;
  const selected = Array.isArray(rows)
    ? rows.filter(row => row?.range_key === 'BACKGROUND') : [];
  if (selected.length !== 1) fail('SOURCE_BUNDLE_MISMATCH');
  return selected[0];
}

function validateSourceBundle(loaded, basis, registration) {
  const bundle = loaded?.bundle || loaded;
  const sourceBinding = basis.fact_account.source_binding;
  if (!ownPlainData(bundle) || bundle.bundle_id !== registration.source_bundle_id
    || bundle.transaction_id !== registration.transaction_id
    || bundle.package_document?.canonical_sha256 !== sourceBinding.canonical_sha256
    || bundle.ordered_section?.document_id !== sourceBinding.document_id) {
    fail('SOURCE_BUNDLE_MISMATCH');
  }
  if(sourceBinding.source_collection){
    const checked=require('./combined-source-collection').verifySourceBundles({binding:sourceBinding,
      bundles:loaded.sources,transaction_id:registration.transaction_id});
    return {source_unit_ids:checked.source_units.map(row=>row.source_unit_id),source_units:checked.source_units};
  }
  const range = backgroundRange(bundle);
  const boundRange = sourceBinding.background_range;
  if (range.document_id !== sourceBinding.document_id) fail('SOURCE_BUNDLE_MISMATCH');
  for (const key of ['start_byte', 'end_byte', 'text_sha256']) {
    if (range[key] !== boundRange?.[key]) fail('SOURCE_BUNDLE_MISMATCH');
  }
  if (!isDeepStrictEqual(range.source_unit_ids, boundRange.source_unit_ids)) {
    fail('SOURCE_BUNDLE_MISMATCH');
  }
  return range;
}

function validateBasis(basis, registration) {
  if (!ownPlainData(basis) || !ownPlainData(basis.source_account)
    || !ownPlainData(basis.fact_account) || !ownPlainData(basis.source_index)
    || contentId('ordinary-chronological-account', basis.source_account)
      !== registration.source_account_id
    || basis.fact_account.source_account_id !== registration.source_account_id
    || basis.fact_account.account_id !== registration.fact_account_id
    || basis.source_index.source_index_id !== registration.source_index_id
    || basis.source_account.transaction_id !== registration.transaction_id
    || basis.source_account.analysis_snapshot_id !== registration.analysis_snapshot_id
    || !isDeepStrictEqual(basis.source_account.read_scope,
      { analysis_run_id: registration.analysis_run_id })
    || basis.fact_account.source_binding?.analysis_snapshot_id
      !== registration.analysis_snapshot_id
    || !isDeepStrictEqual(basis.fact_account.source_binding?.read_scope,
      { analysis_run_id: registration.analysis_run_id })) fail('BASIS_MISMATCH');
}

function validatePrepared(prepared, preview, registration) {
  const expectedEvents = preview.draft.events.map(event => event?.id);
  if (!prepared || typeof prepared !== 'object'
    || prepared.reading_revision !== registration.reading_revision
    || !Array.isArray(prepared.event_ids)
    || !isDeepStrictEqual(prepared.event_ids, expectedEvents)
    || new Set(prepared.event_ids).size !== prepared.event_ids.length
    || prepared.event_ids.some(eventId => !typedId(eventId, 'occurrence'))
    || typeof prepared.getEventDetail !== 'function') fail('DETAIL_SET_MISMATCH');
}

function sourceRows(preview, basis, sourceBundle, range) {
  const indexed = new Map(basis.source_index.source_units.map(row =>
    [row.index, row.source_unit_id]));
  const bundle = sourceBundle?.bundle || sourceBundle;
  const sourceUnits=range.source_units||bundle?.source_units||[];
  const bundled = new Map(sourceUnits.map(row =>
    [row.source_unit_id, row]));
  const selectedIds = range.source_unit_ids;
  if (indexed.size !== basis.source_index.source_units.length
    || basis.source_index.source_units.some((row, index) => row?.index !== index)
    || bundled.size !== sourceUnits.length
    || preview.sourceUnits.length !== indexed.size
    || !isDeepStrictEqual([...indexed.values()], selectedIds)) {
    fail('SOURCE_SET_MISMATCH');
  }
  return deepFreeze(preview.sourceUnits.map((row, index) => {
    const sourceUnitId = indexed.get(index);
    const source = bundled.get(sourceUnitId);
    if (row?.index !== index || typeof row.text !== 'string' || !row.text.trim()
      || !typedId(sourceUnitId, 'source-unit') || source?.text !== row.text) {
      fail('SOURCE_SET_MISMATCH');
    }
    return { index, source_unit_id: sourceUnitId, text: source.text };
  }));
}

function bindingFor(registration, eventIds) {
  const body = { schema: BINDING_SCHEMA, selection_kind: 'COMBINED_READING',
    registration_id: registration.registration_id,
    registration_key: registration.registration_key,
    transaction_id: registration.transaction_id,
    analysis_run_id: registration.analysis_run_id,
    analysis_snapshot_id: registration.analysis_snapshot_id,
    source_bundle_id: registration.source_bundle_id,
    reading_revision: registration.reading_revision, preview_id: registration.preview_id,
    source_account_id: registration.source_account_id,
    fact_account_id: registration.fact_account_id,
    event_account_id: registration.event_account_id,
    source_index_id: registration.source_index_id, layout_id: registration.layout_id,
    event_ids: [...eventIds] };
  return deepFreeze({ ...body,
    binding_id: contentId('registered-combined-reading-binding', body) });
}

function validateEventDetail(detail, eventId, binding) {
  if (!ownPlainData(detail)) fail('EVENT_DETAIL_MISMATCH');
  const body = clone(detail);
  const detailId = body.detail_id;
  delete body.detail_id;
  if (detail.schema !== 'combined-event-detail/1'
    || detailId !== contentId('combined-event-detail', body)
    || detail.event?.event_id !== eventId
    || detail.binding?.source_account_id !== binding.source_account_id
    || detail.binding?.fact_account_id !== binding.fact_account_id
    || detail.binding?.event_account_id !== binding.event_account_id
    || detail.binding?.source_index_id !== binding.source_index_id
    || detail.binding?.layout_id !== binding.layout_id
    || detail.binding?.reading_revision !== binding.reading_revision) {
    fail('EVENT_DETAIL_MISMATCH');
  }
  return deepFreeze(clone(detail));
}

function createRegisteredCombinedReadingResolver({ registrations, loadPreview, loadBasis,
  loadSourceBundle, bindDetails, loadReportedOccurrenceAnalysis } = {}) {
  const detailBinder = bindDetails || ((input) =>
    require('./lawyer-reading-prepared-detail').createBoundSharedEventDetails(input));
  if (!Array.isArray(registrations) || !registrations.length
    || ![loadPreview, loadBasis, loadSourceBundle, detailBinder]
      .every(value => typeof value === 'function')) fail('DEPENDENCY_REQUIRED');
  const saved = registrations.map(validateRegistration);
  const byKey = new Map(saved.map(row => [row.registration_key, row]));
  if (byKey.size !== saved.length
    || new Set(saved.map(row => row.registration_id)).size !== saved.length) {
    fail('REGISTRATION_CONFLICT');
  }

  const verified = new Map();

  function verify(registration) {
    if (verified.has(registration.registration_id)) {
      return verified.get(registration.registration_id);
    }
    const pending = (async () => {
      const preview = await loadPreview({ source: 'shared',
        revision: registration.reading_revision,registration_id:registration.registration_id });
      validatePreview(preview, registration);
      const basis = await loadBasis({ reading_revision: registration.reading_revision,
        preview_id: registration.preview_id,registration_id:registration.registration_id });
      validateBasis(basis, registration);
      const sourceBundle = await loadSourceBundle({ source_bundle_id:
        registration.source_bundle_id, transaction_id: registration.transaction_id,registration_id:registration.registration_id });
      const range=validateSourceBundle(sourceBundle, basis, registration);
      const occurrence=require('./registered-reported-occurrence-context');
      let reportedOccurrenceContext;
      if(occurrence.needsReportedOccurrenceContext(basis)||loadReportedOccurrenceAnalysis!==undefined){
        if(typeof loadReportedOccurrenceAnalysis!=='function')fail('REPORTED_OCCURRENCE_ANALYSIS_REQUIRED');
        const analysis=await loadReportedOccurrenceAnalysis({registration_id:registration.registration_id,
          analysis_run_id:registration.analysis_run_id,analysis_snapshot_id:registration.analysis_snapshot_id});
        const processing=analysis?.analysisRun?.candidate_proof_processing!==undefined||analysis?.analysisSnapshot?.candidate_proof_processing!==undefined;
        if(!analysis||Object.keys(analysis).sort().join('|')!==(processing?'analysisModelStore|analysisRun|analysisSnapshot':'analysisRun|analysisSnapshot'))fail('REPORTED_OCCURRENCE_ANALYSIS_INVALID');
        reportedOccurrenceContext=occurrence.createRegisteredReportedOccurrenceContext({registration,basis,sourceBundle,
          analysisRun:analysis.analysisRun,analysisSnapshot:analysis.analysisSnapshot,
          ...(processing?{analysisModelStore:analysis.analysisModelStore}:{})});
      }
      let prepared;
      try { prepared = await detailBinder({ preview, basis,...(reportedOccurrenceContext===undefined?{}:{reportedOccurrenceContext}) }); }
      catch { fail('DETAIL_BINDING_INVALID'); }
      validatePrepared(prepared, preview, registration);
      return { binding: bindingFor(registration, prepared.event_ids), prepared,
        eventDetails: new Map(), sourceParagraphs: new Map(),
        preview: deepFreeze(clone(preview)),
        sources: sourceRows(preview, basis, sourceBundle,range) };
    })();
    verified.set(registration.registration_id, pending);
    pending.catch(() => {
      if (verified.get(registration.registration_id) === pending) {
        verified.delete(registration.registration_id);
      }
    });
    return pending;
  }

  async function resolveInternal(rawInput) {
    const input = validateSelection(rawInput);
    const registration = byKey.get(input.registration_key);
    if (!registration || registration.transaction_id !== input.transaction_id
      || registration.reading_revision !== input.reading_revision) fail('SELECTION_MISMATCH');
    return verify(registration);
  }

  async function resolve(input) {
    return (await resolveInternal(input)).binding;
  }

  async function resolvePreview(input) {
    const { binding, preview } = await resolveInternal(input);
    return deepFreeze({ binding, preview });
  }

  async function resolveEvent(rawInput) {
    if (!exactKeys(rawInput, [...SELECTION_KEYS, 'event_id'])
      || !typedId(rawInput.event_id, 'occurrence')) fail('EVENT_INPUT_INVALID');
    const eventId = rawInput.event_id;
    const input = Object.fromEntries(SELECTION_KEYS.map(key => [key, rawInput[key]]));
    const { binding } = await resolveInternal(input);
    if (!binding.event_ids.includes(eventId)) fail('EVENT_NOT_BOUND');
    return deepFreeze({ binding, event_binding: {
      reading_revision: binding.reading_revision, event_id: eventId } });
  }

  async function resolveCommentTarget(rawInput) {
    if (!exactKeys(rawInput, [...SELECTION_KEYS, 'event_id'])
      || (!typedId(rawInput.event_id, 'occurrence')
        && !typedId(rawInput.event_id, 'combined-timeline-group'))) {
      fail('EVENT_INPUT_INVALID');
    }
    const eventId = rawInput.event_id;
    const input = Object.fromEntries(SELECTION_KEYS.map(key => [key, rawInput[key]]));
    const { binding, preview } = await resolveInternal(input);
    const groups = preview.viewSelections?.timeline_groups;
    const groupIds = Array.isArray(groups) ? groups.map(row => row?.group_id) : [];
    if (!binding.event_ids.includes(eventId) && !groupIds.includes(eventId)) {
      fail('EVENT_NOT_BOUND');
    }
    return deepFreeze({ binding, event_binding: {
      reading_revision: binding.reading_revision, event_id: eventId } });
  }

  async function resolveEventDetail(rawInput) {
    if (!exactKeys(rawInput, [...SELECTION_KEYS, 'event_id'])
      || !typedId(rawInput.event_id, 'occurrence')) fail('EVENT_INPUT_INVALID');
    const eventId = rawInput.event_id;
    const input = Object.fromEntries(SELECTION_KEYS.map(key => [key, rawInput[key]]));
    const { binding, prepared, eventDetails } = await resolveInternal(input);
    if (!binding.event_ids.includes(eventId)) fail('EVENT_NOT_BOUND');
    if (eventDetails.has(eventId)) return eventDetails.get(eventId);
    let detail;
    try { detail = prepared.getEventDetail(eventId); }
    catch { fail('EVENT_DETAIL_INVALID'); }
    const resolved = deepFreeze({ binding, event_detail:
      validateEventDetail(detail, eventId, binding) });
    eventDetails.set(eventId, resolved);
    return resolved;
  }

  async function resolveSource(rawInput) {
    if (!exactKeys(rawInput, [...SELECTION_KEYS, 'source_index'])
      || !Number.isSafeInteger(rawInput.source_index) || rawInput.source_index < 0) {
      fail('SOURCE_INPUT_INVALID');
    }
    const input = Object.fromEntries(SELECTION_KEYS.map(key => [key, rawInput[key]]));
    const { binding, sources } = await resolveInternal(input);
    const source = sources[rawInput.source_index];
    if (!source || source.index !== rawInput.source_index) fail('SOURCE_NOT_BOUND');
    return deepFreeze({ binding, source });
  }

  async function resolveSourceParagraph(rawInput){
    const {binding}=await resolveSource(rawInput);
    const input=Object.fromEntries(SELECTION_KEYS.map(key=>[key,rawInput[key]]));
    const {prepared,sourceParagraphs}=await resolveInternal(input);
    if(sourceParagraphs.has(rawInput.source_index))return sourceParagraphs.get(rawInput.source_index);
    if(typeof prepared.getSourceParagraph!=='function')fail('SOURCE_DETAIL_UNAVAILABLE');
    const paragraph=prepared.getSourceParagraph(rawInput.source_index);
    if(paragraph.index!==rawInput.source_index||paragraph.reading_revision!==binding.reading_revision)fail('SOURCE_NOT_BOUND');
    const resolved=deepFreeze({binding,paragraph});
    sourceParagraphs.set(rawInput.source_index,resolved);
    return resolved;
  }

  return Object.freeze({ resolve, resolvePreview, resolveEvent, resolveCommentTarget,
    resolveEventDetail, resolveSource,resolveSourceParagraph });
}

module.exports = { REGISTRATION_SCHEMA, BINDING_SCHEMA,
  createRegisteredCombinedReadingRegistration, createRegisteredCombinedReadingResolver };
