'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { resolveRegisteredCombinedReadingPage }
  = require('../lib/server/registered-combined-reading-page');
const { splitDemandQuery, createRegisteredCombinedReadingDemandHandler,
  createRegisteredCombinedReadingNotesHandler }
  = require('../lib/server/registered-combined-reading-api');

const transactionId = '1'.repeat(64);
const revision = '2'.repeat(64);
const eventId = `occurrence:${'3'.repeat(64)}`;
const registrationId = `registered-combined-reading:${'4'.repeat(64)}`;
const bindingId = `registered-combined-reading-binding:${'5'.repeat(64)}`;
const previewId = `combined-lawyer-reading-preview:${'6'.repeat(64)}`;
const selection = { selection_kind: 'COMBINED_READING',
  registration_key: 'metsera-combined-reading-v4', transaction_id: transactionId,
  reading_revision: revision };
const query = { dealId: transactionId, selection_kind: selection.selection_kind,
  registration_key: selection.registration_key, reading_revision: revision };
const env = { NODE_ENV: 'development' };

test('anonymous preview access is limited to the exact Inphi GET selection', async () => {
  const { registration } = require('../lib/server/registered-inphi-reviewed-connected-reading');
  const { createRegisteredCombinedReadingSearchHandler }
    = require('../lib/server/registered-combined-reading-search-api');
  const inphi = { selection_kind: registration.selection_kind,
    registration_key: registration.registration_key, transaction_id: registration.transaction_id,
    reading_revision: registration.reading_revision };
  const preview = { VERCEL_ENV: 'preview' };
  const cases = [
    { selection, env: preview, method: 'GET', status: 401 },
    ...Object.keys(inphi).flatMap(key => [
      { selection: { ...inphi, [key]: 'other' }, env: preview, method: 'GET', status: 401 },
      { selection: { ...inphi, [key]: [inphi[key]] }, env: preview, method: 'GET', status: 401 },
    ]),
    { selection: inphi, env, method: 'GET', status: 401 },
    { selection: inphi, env: { VERCEL_ENV: 'production' }, method: 'GET', status: 404 },
    ...['POST', 'PUT', 'DELETE', 'HEAD'].map(method =>
      ({ selection: inphi, env: preview, method, status: 401 })),
  ];
  for (const candidate of cases) {
    let reads = 0;
    const options = { environment: () => candidate.env,
      runtimeProvider() { reads++; throw Error('MUST_NOT_READ'); } };
    const { transaction_id: dealId, ...selector } = candidate.selection;
    const res = response();
    const result = await resolveRegisteredCombinedReadingPage({
      req: { method: candidate.method }, res, params: { dealId },
      query: { dealId, ...selector }, env: candidate.env }, options);
    if (candidate.status === 404) assert.deepEqual(result, { notFound: true });
    else assert.equal(res.statusCode, candidate.status);
    for (const create of [createRegisteredCombinedReadingDemandHandler,
      createRegisteredCombinedReadingSearchHandler]) {
      const apiResponse = response();
      await create(options)({ method: candidate.method, query: candidate.selection }, apiResponse);
      assert.equal(apiResponse.statusCode, candidate.status);
    }
    assert.equal(reads, 0);
  }
  for (const method of ['GET', 'PUT']) {
    let stores = 0;
    const res = response();
    await createRegisteredCombinedReadingNotesHandler({ environment: () => preview,
      storeProvider() { stores++; } })({ method, query: { ...inphi, eventId },
      body: { ...inphi, eventId, text: 'Unauthorised', version: 0 } }, res);
    assert.equal(res.statusCode, 401);
    assert.equal(stores, 0);
  }
});

test('anonymous Inphi search offers saved reading only, without protected action calls', async () => {
  const { registration } = require('../lib/server/registered-inphi-reviewed-connected-reading');
  const result = await resolveRegisteredCombinedReadingPage({ req: { method: 'GET' },
    res: response(), params: { dealId: registration.transaction_id },
    query: { dealId: registration.transaction_id, selection_kind: registration.selection_kind,
      registration_key: registration.registration_key, reading_revision: registration.reading_revision,
      view: 'search' }, env: { VERCEL_ENV: 'preview', STORYLINES_HOSTED_QUESTIONS_ENABLED: '1',
      STORYLINES_QUESTION_WORKER_HOST: 'local' } },
  { searchRuntimeProvider: () => ({ metadata: async () => ({ indexId: 'saved' }) }) });
  assert.equal(result.props.registeredCombinedSearch.metadata.savedMeaningAvailable, false);
  assert.equal(result.props.registeredCombinedSearch.metadata.hostedQuestionsAvailable, undefined);
});

test('hosted saved-question URL reloads only on Search and form remains opt-in',async()=>{
 const resolve=(extra={},settings=env)=>resolveRegisteredCombinedReadingPage({req:{},res:response(),params:{dealId:transactionId},query:{...query,view:'search',question_job:'hosted-combined-question-job:'+'a'.repeat(64),...extra},env:settings},
  {authenticate(){},searchRuntimeProvider:()=>({metadata:async()=>({indexId:'saved'})})});
 assert.equal((await resolve()).props.registeredCombinedSearch.metadata.hostedQuestionsAvailable,undefined);
 assert.equal((await resolve({}, {...env,STORYLINES_HOSTED_QUESTIONS_ENABLED:'1',STORYLINES_QUESTION_WORKER_HOST:'local'})).props.registeredCombinedSearch.metadata.hostedQuestionsAvailable,true);
 for(const extra of [{view:'timeline'},{question_job:'bad'},{question_job:['bad']}])assert.deepEqual(await resolve(extra),{notFound:true});
});
test('numeric Search URLs survive hard reload and reject incomplete or incompatible filters',async()=>{
  const filters={view:'search',value_min:'70',value_max:'70',value_kind:'RESULT',value_unit:'MONEY',value_currency:'$',value_basis:'PER_SHARE',value_timing:'ANY'};
  let reads=0;
  const resolve=extra=>resolveRegisteredCombinedReadingPage({req:{},res:response(),params:{dealId:transactionId},query:{...query,...filters,...extra},env},
    {authenticate(){},searchRuntimeProvider:()=>({metadata:async()=>{reads++;return {indexId:'saved'};}})});
  assert.equal((await resolve({})).props.registeredCombinedSearch.metadata.indexId,'saved');
  for(const extra of [{view:'timeline'},{value_min:'no'},{value_kind:undefined},{value_unit:'PERCENT'},{value_min:['70']},{value_max:'20'}])assert.deepEqual(await resolve(extra),{notFound:true});
  assert.equal(reads,1);
});

test('shared reader reports safe file failure codes without exposing paths', async () => {
  const { loadLawyerReadingPreview } = require('../lib/server/lawyer-reading-preview');
  const reports = [];
  const directory = await fs.promises.mkdtemp(path.join(require('node:os').tmpdir(), 'shared-reader-error-'));
  try {
    const value = await loadLawyerReadingPreview({ directory, source: 'shared', revision: 'a'.repeat(64),
      reportUnavailable: report => reports.push(report) });
    assert.equal(value.draft, null);
    assert.deepEqual(reports, [{ stage: 'file', code: 'ENOENT' }]);
  } finally { await fs.promises.rm(directory, { recursive: true, force: true }); }
});

test('unavailable readings log only a bounded error code, never error text or credentials', async () => {
  for (const [error, expected] of [
    [new Error('REGISTERED_COMBINED_READING_BINDING_PREVIEW_MISMATCH'), 'REGISTERED_COMBINED_READING_BINDING_PREVIEW_MISMATCH'],
    [Object.assign(new Error('secret /private/path'), { code: 'ENOENT' }), 'ENOENT'],
    [new Error('secret /private/path'), 'UNEXPECTED'],
  ]) {
    const logs = [], res = response();
    await resolveRegisteredCombinedReadingPage({ req: {}, res,
      params: { dealId: transactionId }, query, env }, {
      authenticate() {}, runtimeProvider() { throw error; },
      reportUnavailable: value => logs.push(value),
    });
    assert.equal(res.statusCode, 503);
    assert.deepEqual(logs, [{ code: expected }]);
  }
});

function response() {
  return { headers: {}, statusCode: 200, setHeader(key, value) {
    this.headers[key] = value;
  }, status(code) { this.statusCode = code; return this; },
  json(value) { this.value = value; return this; } };
}

function pageRuntime(calls) {
  return { async readPage(value) {
    calls.push(['page', value]);
    return { binding: { registration_id: registrationId, binding_id: bindingId,
      transaction_id: transactionId }, preview: { draft: { events: [] },
      sourceUnits: [], revision, previewId, sourceMode: 'shared', fixture: false,
      demand: { schema: 'storylines-lawyer-reading-demand/1.0.0',
        preview_id: previewId, source_count: 95 } } };
  }, async resolveCommentTarget(value, id) {
    calls.push(['event', value, id]);
    if (id !== eventId) throw new Error('UNKNOWN');
  } };
}

test('the private deal page resolves one exact registered reading', async () => {
  const calls = [], res = response();
  const result = await resolveRegisteredCombinedReadingPage({ req: {}, res,
    params: { dealId: transactionId }, query: { ...query, view: 'board', event: eventId },
    env }, { authenticate() {}, runtimeProvider: async () => pageRuntime(calls) });
  assert.equal(result.props.registeredCombinedReading.view, 'board');
  assert.equal(result.props.registeredCombinedReading.initialEventId, eventId);
  assert.deepEqual(result.props.registeredCombinedReading.demand.request_context,
    selection);
  assert.deepEqual(result.props.registeredCombinedReading.notes.request_context,
    selection);
  assert.equal(result.props.registeredCombinedReading.route.pathname,
    `/storylines/deals/${transactionId}`);
  assert.equal(result.props.registeredCombinedReading.demand.binding_id, bindingId);
  assert.deepEqual(calls, [['page', selection], ['event', selection, eventId]]);
  assert.equal(res.headers['Cache-Control'], 'private, no-store, max-age=0');
  assert.equal(res.headers.Vary, 'Authorization');
});

test('the private deal page resolves registered search metadata without loading account payload', async () => {
  let accountReads = 0, searchReads = 0;
  const metadata = { indexId: 'combined-search-index:' + '9'.repeat(64),
    registrationId, bindingId, requestContext: selection };
  const result = await resolveRegisteredCombinedReadingPage({ req: {},
    res: response(), params: { dealId: transactionId },
    query: { ...query, view: 'search' }, env }, { authenticate() {},
    runtimeProvider() { accountReads += 1; },
    searchRuntimeProvider: async () => ({ async metadata(input) {
      searchReads += 1; assert.deepEqual(input, selection); return metadata;
    } }) });
  assert.deepEqual(result, { props: { registeredCombinedUnavailable: null,
    registeredCombinedReading: null,
    registeredCombinedSearch: { dealName: 'Metsera / Pfizer', metadata } } });
  assert.equal(accountReads, 0); assert.equal(searchReads, 1);
});

test('hosted comments are explicitly unavailable until preview storage is enabled', async () => {
  for (const [settings, available, storage] of [
    [{ NODE_ENV: 'development' }, true, 'local'],
    [{ VERCEL_ENV: 'preview' }, false, 'server'],
    [{ VERCEL_ENV: 'preview', STORYLINES_REGISTERED_READING_NOTES_STORE: 'filesystem' }, false, 'server'],
    [{ VERCEL_ENV: 'preview', STORYLINES_REGISTERED_READING_NOTES_STORE: 'supabase' }, true, 'server'],
  ]) {
    const result = await resolveRegisteredCombinedReadingPage({ req: {}, res: response(),
      params: { dealId: transactionId }, query, env: settings },
    { authenticate() {}, runtimeProvider: async () => pageRuntime([]) });
    assert.equal(result.props.registeredCombinedReading.notes.available, available);
    assert.equal(result.props.registeredCombinedReading.notes.storage, storage);
    assert.deepEqual(result.props.registeredCombinedReading.notes.request_context, selection);
  }
});

test('a refreshed registered search URL accepts its exact bounded filters', async () => {
  const filters = { q: 'board review', concept: 'process.board_meeting',
    party: 'Pfizer', from: '2025-08-01', to: '2025-09-30' };
  let searchReads = 0;
  const result = await resolveRegisteredCombinedReadingPage({ req: {},
    res: response(), params: { dealId: transactionId },
    query: { ...query, view: 'search', ...filters }, env }, { authenticate() {},
    runtimeProvider() { throw new Error('ACCOUNT_MUST_NOT_LOAD'); },
    searchRuntimeProvider: async () => ({ async metadata(input) {
      searchReads += 1; assert.deepEqual(input, selection); return { indexId: 'fixed' };
    } }) });
  assert.equal(result.props.registeredCombinedSearch.metadata.indexId, 'fixed');
  assert.equal(searchReads, 1);
});

test('search filters are rejected on other views and when malformed', async () => {
  const cases = [
    { ...query, view: 'timeline', q: 'board' },
    { ...query, q: 'board' },
    { ...query, view: 'search', q: '' },
    { ...query, view: 'search', q: 'x'.repeat(301) },
    { ...query, view: 'search', party: ['Pfizer'] },
    { ...query, view: 'search', concept: 'Board meeting' },
    { ...query, view: 'search', from: '2025-02-30' },
    { ...query, view: 'search', from: '2025-09-01', to: '2025-08-01' },
    { ...query, view: 'search', event: eventId }
  ];
  for (const candidate of cases) {
    let reads = 0;
    assert.deepEqual(await resolveRegisteredCombinedReadingPage({ req: {},
      res: response(), params: { dealId: transactionId }, query: candidate, env },
    { authenticate() {}, runtimeProvider() { reads += 1; },
      searchRuntimeProvider() { reads += 1; } }), { notFound: true });
    assert.equal(reads, 0);
  }
});

test('legacy, job and release links remain outside the combined branch', async () => {
  for (const candidate of [{ dealId: transactionId },
    { dealId: transactionId, job_id: `ordinary-analysis-job:${'7'.repeat(64)}` },
    { dealId: transactionId, job_id: `ordinary-analysis-job:${'7'.repeat(64)}`,
      storyline_release_id: `storyline-release:${'8'.repeat(64)}` }]) {
    assert.equal(await resolveRegisteredCombinedReadingPage({ req: {},
      res: response(), params: { dealId: transactionId }, query: candidate, env }), null);
  }
});

test('mixed, malformed and production selectors stop before runtime reads', async () => {
  const cases = [{ ...query, job_id: `ordinary-analysis-job:${'7'.repeat(64)}` },
    { ...query, storyline_release_id: `storyline-release:${'8'.repeat(64)}` },
    { ...query, registration_key: ['one', 'two'] },
    { ...query, reading_revision: 'bad' }, { ...query, extra: 'x' },
    { ...query, view: 'latest' }, { ...query, event: 'bad' }];
  for (const candidate of cases) {
    let reads = 0;
    assert.deepEqual(await resolveRegisteredCombinedReadingPage({ req: {},
      res: response(), params: { dealId: transactionId }, query: candidate, env },
    { authenticate() {}, runtimeProvider() { reads += 1; } }), { notFound: true });
    assert.equal(reads, 0);
  }
  let reads = 0;
  assert.deepEqual(await resolveRegisteredCombinedReadingPage({ req: {}, res: response(),
    params: { dealId: transactionId }, query, env: { VERCEL_ENV: 'production' } },
  { authenticate() {}, runtimeProvider() { reads += 1; } }), { notFound: true });
  assert.equal(reads, 0);
});

test('the combined page requires reviewer authentication before runtime reads', async () => {
  const res = response(); let reads = 0;
  const result = await resolveRegisteredCombinedReadingPage({ req: {}, res,
    params: { dealId: transactionId }, query, env }, { authenticate() {
    throw new Error('AUTH');
  }, runtimeProvider() { reads += 1; } });
  assert.equal(res.statusCode, 401);
  assert.equal(result.props.registeredCombinedReading, null);
  assert.equal(reads, 0);
});

test('an unknown registered selection or event returns not found', async () => {
  for (const message of ['REGISTERED_COMBINED_READING_BINDING_SELECTION_MISMATCH',
    'REGISTERED_COMBINED_READING_BINDING_EVENT_NOT_BOUND']) {
    assert.deepEqual(await resolveRegisteredCombinedReadingPage({ req: {},
      res: response(), params: { dealId: transactionId },
      query: { ...query, ...(message.includes('EVENT') ? { event: eventId } : {}) },
      env }, { authenticate() {}, runtimeProvider: async () => ({
        async readPage() { if (!message.includes('EVENT')) throw new Error(message);
          return pageRuntime([]).readPage(selection); },
        async resolveCommentTarget() { throw new Error(message); }
      }) }), { notFound: true });
  }
});

test('demand API maps an exact selector and returns the registered result', async () => {
  const calls = [], res = response();
  const handler = createRegisteredCombinedReadingDemandHandler({ environment: () => env,
    authenticate() {}, runtimeProvider: async () => ({ async demand(selected, demand) {
      calls.push([selected, demand]); return { registration_id: registrationId,
        binding_id: bindingId, mode: 'sources' };
    } }) });
  await handler({ method: 'GET', query: { ...selection, mode: 'sources',
    revision, preview_id: previewId, index: '0' } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls, [[selection, { mode: 'sources', revision,
    preview_id: previewId, index: '0' }]]);
  assert.equal(res.value.binding_id, bindingId);
  assert.equal(res.headers['Cache-Control'], 'private, no-store, max-age=0');
});

test('demand API rejects mixed selectors, writes, production and failed auth', async () => {
  let reads = 0;
  const runtimeProvider = () => { reads += 1; };
  const base = { method: 'GET', query: { ...selection, mode: 'sources',
    revision, preview_id: previewId, index: '0' } };
  let res = response();
  let handler = createRegisteredCombinedReadingDemandHandler({ environment: () => env,
    authenticate() {}, runtimeProvider });
  await handler({ ...base, method: 'POST' }, res);
  assert.equal(res.statusCode, 405);
  res = response();
  await handler({ ...base, query: { ...base.query,
    job_id: `ordinary-analysis-job:${'7'.repeat(64)}` } }, res);
  assert.equal(res.statusCode, 400);
  handler = createRegisteredCombinedReadingDemandHandler({ environment: () => env,
    authenticate() { throw new Error('AUTH'); }, runtimeProvider });
  res = response(); await handler(base, res); assert.equal(res.statusCode, 401);
  handler = createRegisteredCombinedReadingDemandHandler({ environment: () =>
    ({ VERCEL_ENV: 'production' }), authenticate() {}, runtimeProvider });
  res = response(); await handler(base, res); assert.equal(res.statusCode, 404);
  assert.equal(reads, 0);
});

test('notes API binds reads and writes to the original registered comment key', async () => {
  const calls = [], store = { async load(value) { calls.push(['load', value]);
    return { text: 'Saved', version: 2 };
  }, async save(value) { calls.push(['save', value]);
    return { text: value.text, version: value.version + 1 };
  } };
  const runtime = { async resolveCommentTarget(selected, id) {
    calls.push(['bind', selected, id]);
    return { binding: { registration_id: registrationId, binding_id: bindingId },
      event_binding: { reading_revision: revision, event_id: id } };
  } };
  const handler = createRegisteredCombinedReadingNotesHandler({ environment: () => env,
    authenticate() {}, sameOrigin() { calls.push(['origin']); },
    runtimeProvider: async () => runtime, storeProvider: async () => store });
  let res = response();
  await handler({ method: 'GET', query: { ...selection, eventId } }, res);
  assert.equal(res.statusCode, 200); assert.equal(res.value.text, 'Saved');
  assert.equal(res.value.binding_id, bindingId);
  res = response();
  await handler({ method: 'PUT', body: { ...selection, eventId,
    text: 'Next', version: 2 } }, res);
  assert.equal(res.statusCode, 200); assert.equal(res.value.version, 3);
  assert.deepEqual(calls, [
    ['bind', selection, eventId], ['load', { revision, eventId }], ['origin'],
    ['bind', selection, eventId], ['save', { revision, eventId,
      text: 'Next', version: 2 }]
  ]);
});

test('notes API rejects mixed or cross-origin writes before storage', async () => {
  let binds = 0, stores = 0;
  const handler = createRegisteredCombinedReadingNotesHandler({ environment: () => env,
    authenticate() {}, sameOrigin() { throw new Error('PHASE1B_CROSS_ORIGIN_FORBIDDEN'); },
    runtimeProvider: async () => ({ resolveCommentTarget() { binds += 1; } }),
    storeProvider: async () => { stores += 1; } });
  let res = response();
  await handler({ method: 'PUT', body: { ...selection, eventId,
    text: 'Next', version: 0 } }, res);
  assert.equal(res.statusCode, 400);
  res = response();
  await handler({ method: 'GET', query: { ...selection, eventId,
    storyline_release_id: `storyline-release:${'8'.repeat(64)}` } }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(binds, 0); assert.equal(stores, 0);
});

test('notes API records server-verified reviewer identity and rejects identity supplied in the body', async () => {
  let saved;
  const handler = createRegisteredCombinedReadingNotesHandler({ environment: () => env,
    authenticate() { return { reviewer_id: 'server-reviewer' }; }, sameOrigin() {},
    runtimeProvider: async () => ({ async resolveCommentTarget(selected, id) {
      return { binding: { registration_id: registrationId, binding_id: bindingId },
        event_binding: { reading_revision: revision, event_id: id } };
    } }), storeProvider: async () => ({ async save(value) {
      saved = value; return { text: value.text, version: value.version + 1 };
    } }) });
  const body = { ...selection, eventId, text: 'My comment', version: 0 };
  let res = response();
  await handler({ method: 'PUT', body: { ...body, reviewer_id: 'forged-reviewer' } }, res);
  assert.equal(res.statusCode, 400); assert.equal(saved, undefined);
  res = response(); await handler({ method: 'PUT', body }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(saved.reviewer_id, 'server-reviewer');
  assert.deepEqual(Object.keys(res.value).sort(), ['binding_id', 'registration_id', 'text', 'version']);
});

test('unconfigured hosted notes stop without falling back to machine files', async () => {
  const handler = createRegisteredCombinedReadingNotesHandler({ environment: () =>
    ({ ...env, VERCEL_ENV: 'preview' }), authenticate() { return { reviewer_id: 'ben' }; },
    runtimeProvider: async () => ({ async resolveCommentTarget(selected, id) {
      return { binding: { registration_id: registrationId, binding_id: bindingId },
        event_binding: { reading_revision: revision, event_id: id } };
    } }) });
  const res = response();
  await handler({ method: 'GET', query: { ...selection, eventId } }, res);
  assert.equal(res.statusCode, 503);
  assert.match(res.value.error, /draft text has not been replaced/);
});

test('query splitting never accepts selector aliases', () => {
  assert.deepEqual(splitDemandQuery({ ...selection, mode: 'view', revision,
    preview_id: previewId, view: 'documents' }), { selection,
    demand: { mode: 'view', revision, preview_id: previewId, view: 'documents' } });
  assert.throws(() => splitDemandQuery({ ...selection,
    transaction_id: [transactionId] }), /QUERY_INVALID/);
});

test('the normal deal route checks registered reading before legacy scopes and reuses the account renderer', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'pages', 'storylines',
    'deals', '[dealId].js'), 'utf8');
  assert(source.indexOf('resolveRegisteredCombinedReadingPage(context)')
    < source.indexOf('resolveSaleProcessReadScopePage(context)'));
  assert.match(source,/<LawyerReadingAccount/);
  assert.doesNotMatch(source,/function RegisteredCombinedReading/);
  assert.ok(source.includes('Corpus - ${registeredCombinedReading.dealName}'));
  assert.ok(source.includes('Corpus - ${registeredCombinedSearch.dealName}'));
});
