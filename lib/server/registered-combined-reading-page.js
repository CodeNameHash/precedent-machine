'use strict';

const { authenticateReviewer } = require('./phase1b-review-route');
const { registeredCombinedReadingRuntime }
  = require('./registered-combined-reading-runtime');
const {VALUE_KEYS,valueFilterFromFields}=require('./combined-search-values');
const { isPublicCombinedPreviewRead } = require('./public-combined-preview-read-access');

const REVISION = /^[a-f0-9]{64}$/;
const EVENT = /^occurrence:[a-f0-9]{64}$/;
const VIEWS = new Set(['timeline', 'board', 'proposals', 'process', 'documents',
  'advisers', 'background', 'search']);
const SELECTOR_KEYS = ['selection_kind', 'registration_key', 'reading_revision'];
const SEARCH_KEYS = ['q', 'concept', 'party', 'from', 'to',...VALUE_KEYS];
const INPHI_REVIEWED_CONNECTED_KEY = 'inphi-reviewed-connected-20261027';

function readingRuntimeForSelection(selection) {
  const completed = require('./completed-reading-packages').completedReadingRuntimesForSelection(selection);
  if (completed) return completed.reading;
  if (selection.registration_key === INPHI_REVIEWED_CONNECTED_KEY) {
    return require('./inphi-reviewed-connected-private-runtime')
      .inphiReviewedConnectedPrivateRuntimes().reading;
  }
  return registeredCombinedReadingRuntime();
}

function searchRuntimeForSelection(selection) {
  const completed = require('./completed-reading-packages').completedReadingRuntimesForSelection(selection);
  if (completed) return completed.search;
  if (selection.registration_key === INPHI_REVIEWED_CONNECTED_KEY) {
    return require('./inphi-reviewed-connected-private-runtime')
      .inphiReviewedConnectedPrivateRuntimes().search;
  }
  return require('./registered-combined-reading-search').registeredCombinedReadingSearchRuntime();
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
}

function privateEnvironment(env) {
  return env.VERCEL_ENV !== 'production'
    && (env.VERCEL_ENV === 'preview' || env.NODE_ENV === 'development');
}

function hasCombinedIntent(query) {
  return SELECTOR_KEYS.some(key => query?.[key] !== undefined);
}

function selectionFromQuery(query, transactionId) {
  return { selection_kind: query.selection_kind,
    registration_key: query.registration_key,
    transaction_id: transactionId, reading_revision: query.reading_revision };
}

function exactDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function validSearchFilters(query) {
  const present = SEARCH_KEYS.filter(key => query[key] !== undefined);
  if (present.length && query.view !== 'search') return false;
  if (present.some(key => Array.isArray(query[key]))) return false;
  if(VALUE_KEYS.some(key=>query[key]!==undefined&&typeof query[key]!=='string'))return false;
  try{valueFilterFromFields(query);}catch{return false;}
  if (['q', 'party'].some(key => query[key] !== undefined
    && (typeof query[key] !== 'string' || !query[key].trim()
      || query[key].length > 300))) return false;
  if (query.concept !== undefined
    && (typeof query.concept !== 'string'
      || !/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/.test(query.concept))) return false;
  if (['from', 'to'].some(key => query[key] !== undefined
    && !exactDate(query[key]))) return false;
  return !(query.from && query.to && query.from > query.to);
}

function readingPagePreview(preview) {
  const result=Object.fromEntries(['draft','sourceUnits','revision','viewSelections','viewIssues','demand','presentation']
    .filter(key=>Object.hasOwn(preview,key)).map(key=>[key,preview[key]]));
  if(result.draft)result.draft=require('../storylines/reading-page-payload').compactReadingDraft(result.draft);
  if(result.presentation?.events)result.presentation={...result.presentation,
    events:Object.fromEntries(Object.entries(result.presentation.events).filter(([,value])=>value!==null))};
  return result;
}

async function resolveRegisteredCombinedReadingPage({ req, res, params = {}, query = {},
  env = process.env } = {}, { runtimeProvider = readingRuntimeForSelection,
  searchRuntimeProvider = searchRuntimeForSelection,
  authenticate = authenticateReviewer,
  reportUnavailable = value => console.error('REGISTERED_READING_UNAVAILABLE', value),
  processLoader = runtimeProvider === readingRuntimeForSelection
    ? require('./prepared-process-summary').loadPreparedProcessSummary : null } = {}) {
  if (!hasCombinedIntent(query)) return null;
  if (!privateEnvironment(env)) return { notFound: true };
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Vary', 'Authorization');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  let anonymousRead = false;
  try { authenticate(req, env); } catch {
    if (isPublicCombinedPreviewRead(req, env, selectionFromQuery(query, params.dealId))) {
      anonymousRead = true;
    } else {
      res.statusCode = 401;
      res.setHeader('WWW-Authenticate',
        'Basic realm="Deal Storylines review", charset="UTF-8"');
      return { props: { registeredCombinedReading: null,
        registeredCombinedUnavailable: 'Sign in with an authorised reviewer credential.' } };
    }
  }
  const optional = [...(query.view === undefined ? [] : ['view']),
    ...(query.question_job === undefined ? [] : ['question_job']),
    ...(query.event === undefined ? [] : ['event']),
    ...SEARCH_KEYS.filter(key => query[key] !== undefined)];
  if (!exactKeys(query, ['dealId', ...SELECTOR_KEYS, ...optional])
    || typeof params.dealId !== 'string' || !REVISION.test(params.dealId)
    || query.dealId !== params.dealId
    || query.selection_kind !== 'COMBINED_READING'
    || Array.isArray(query.registration_key) || !query.registration_key
    || Array.isArray(query.reading_revision)
    || !REVISION.test(query.reading_revision || '')
    || (query.view !== undefined
      && (Array.isArray(query.view) || !VIEWS.has(query.view)))
    || !validSearchFilters(query)
    || (query.question_job !== undefined && (query.view !== 'search'
      || typeof query.question_job !== 'string'
      || !/^hosted-combined-question-job:[a-f0-9]{64}$/.test(query.question_job)))
    || (query.event !== undefined
      && (Array.isArray(query.event) || !EVENT.test(query.event)
        || query.view === 'search'))) {
    return { notFound: true };
  }
  const selection = selectionFromQuery(query, params.dealId);
  try {
    if (query.view === 'search') {
      const searchMetadata = await (await searchRuntimeProvider(selection)).metadata(selection);
      const metadata = {...searchMetadata,
        ...(anonymousRead ? { savedMeaningAvailable: false } : {}),
        ...(!anonymousRead && env.STORYLINES_HOSTED_QUESTIONS_ENABLED === '1'
          && env.STORYLINES_QUESTION_WORKER_HOST ? {hostedQuestionsAvailable:true} : {})};
      return { props: { registeredCombinedUnavailable: null,
        registeredCombinedReading: null,
        registeredCombinedSearch: { dealName: metadata.dealName||'Metsera / Pfizer', metadata } } };
    }
    const prepared = query.event === undefined && processLoader
      ? await processLoader(selection) : null;
    const runtime = prepared ? null : await runtimeProvider(selection);
    const preparedPage = prepared && query.view !== 'process'
      ? { ...prepared.page, preview: { ...prepared.page.preview,
        demand: Object.fromEntries(Object.entries(prepared.page.preview.demand || {})
          .filter(([key]) => key !== 'initial_process_view')) } } : prepared?.page;
    const page = preparedPage || await runtime.readPage(selection);
    if (query.event !== undefined) {
      await runtime.resolveCommentTarget(selection, query.event);
    }
    const selectorQuery = { selection_kind: selection.selection_kind,
      registration_key: selection.registration_key,
      reading_revision: selection.reading_revision };
    return { props: { registeredCombinedUnavailable: null,
      registeredCombinedReading: require('../storylines/reading-page-payload').compactReadingPreview({ ...readingPagePreview(page.preview), binding: {transaction_id:selection.transaction_id},
        dealName: page.dealName||'Deal storyline',hideSearch:page.searchAvailable===false,view: query.view || 'timeline',
        initialEventId: query.event || null,
        demand: { ...page.preview.demand,
          endpoint: '/api/storylines/registered-combined-reading-demand',
          registration_id: page.binding.registration_id,
          binding_id: page.binding.binding_id,
          request_context: { ...selectorQuery,
            transaction_id: selection.transaction_id } },
        route: { pathname: `/storylines/deals/${selection.transaction_id}`,
          query: selectorQuery },
        notes: { endpoint: '/api/storylines/registered-combined-reading-notes',
          available: !anonymousRead && (env.VERCEL_ENV !== 'preview'
            || env.STORYLINES_REGISTERED_READING_NOTES_STORE === 'supabase'),
          storage: env.VERCEL_ENV === 'preview' ? 'server' : 'local',
          registration_id: page.binding.registration_id,
          binding_id: page.binding.binding_id,
          request_context: { ...selectorQuery,
            transaction_id: selection.transaction_id } } }) } };
  } catch (error) {
    if (/_SELECTION_MISMATCH$|_EVENT_NOT_BOUND$/.test(error.message)) {
      return { notFound: true };
    }
    res.statusCode = 503;
    const candidate = error.code || error.message;
    reportUnavailable({ code: /^(?:REGISTERED_|READING_|LOCAL_SOURCE_|COMBINED_|INPHI_)[A-Z0-9_]{1,120}$/.test(candidate)
      || ['ENOENT', 'ELOOP', 'EACCES', 'MODULE_NOT_FOUND'].includes(candidate)
      ? candidate : 'UNEXPECTED' });
    return { props: { registeredCombinedReading: null,
      registeredCombinedUnavailable:
        'The saved combined reading could not be verified.' } };
  }
}

module.exports = { SELECTOR_KEYS, SEARCH_KEYS, VIEWS, privateEnvironment,
  hasCombinedIntent, validSearchFilters, readingPagePreview,
  selectionFromQuery, readingRuntimeForSelection, searchRuntimeForSelection,
  resolveRegisteredCombinedReadingPage };
