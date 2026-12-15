'use strict';
const { skipWithoutLocalRun } = require('./helpers/local-artefacts');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const { createHash } = require('node:crypto');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { loadSavedNarrativePage } = require('../lib/server/saved-narrative-page');
const { prepareCompiledSavedNarrative } = require('../lib/server/prepare-compiled-saved-narrative');
const { SavedNarrative } = require('../components/storylines/SavedNarrative');
const root = path.resolve(__dirname, '..');
const hash = value => createHash('sha256').update(value).digest('hex');
const secret = 'offline-test-secret-with-at-least-32-bytes';
const env = { VERCEL_ENV: 'preview', STORYLINES_REVIEWER_CREDENTIALS_JSON: JSON.stringify([
  { login: 'reviewer', reviewer_id: 'test-reviewer', secret }
]) };
const req = { headers: { authorization: `Basic ${Buffer.from(`reviewer:${secret}`).toString('base64')}` } };
function response() { return { headers: {}, setHeader(key, value) { this.headers[key] = value; } }; }
function fixture(t) {
  const temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'saved-summary-page-')));
  t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
  const base = path.join(temporary, 'server-data/saved-narrative'); fs.mkdirSync(base, { recursive: true });
  return { temporary, base };
}
function render(narrative) { return renderToStaticMarkup(React.createElement(SavedNarrative, { narrative })); }
function escaped(text) { return renderToStaticMarkup(React.createElement('span', null, text)).slice(6, -7); }

test('private route authenticates before configuration or narrative loading and disables caching', async () => {
  const res = response();
  const result = await loadSavedNarrativePage({ req: { headers: {} }, res,
    env: { ...env, STORYLINES_SAVED_NARRATIVE_COMPILED_SHA256: 'a'.repeat(64) },
    rootDirectory: '/nonexistent-private-summary' });
  assert.deepEqual(result, { props: { authenticationRequired: true, narrative: null } });
  assert.equal(res.statusCode, 401);
  assert.equal(res.headers['Cache-Control'], 'private, no-store, max-age=0');
  assert.equal(res.headers.Vary, 'Authorization'); assert.equal(res.headers.Pragma, 'no-cache');
  assert.match(res.headers['WWW-Authenticate'], /^Basic /);
});

test('production, absent configuration and any query refuse without loading a narrative', async () => {
  for (const selected of [{ ...env, VERCEL_ENV: 'production', NODE_ENV: 'development' }, {}]) {
    assert.deepEqual(await loadSavedNarrativePage({ req, res: response(), env: selected }), { notFound: true });
  }
  assert.deepEqual(await loadSavedNarrativePage({ req, res: response(), env }), { notFound: true });
  for (const query of [{ revision: 'other' }, { job_id: 'fake' }, { source: ['one', 'two'] }]) {
    const res = response();
    assert.deepEqual(await loadSavedNarrativePage({ req, res, query,
      env: { ...env, STORYLINES_SAVED_NARRATIVE_COMPILED_SHA256: 'a'.repeat(64) },
      rootDirectory: '/nonexistent-private-summary' }), { notFound: true });
    assert.match(res.headers['Cache-Control'], /no-store/);
  }
});

test('real compiled draft reaches the page with exact sources, separate version checks and limited coverage', async t => {
  if (skipWithoutLocalRun(t, '.extract-runs/metsera-original-reviewed-narrative-recovery-20261018')) return;
  const directory = path.join(root, '.extract-runs/metsera-original-reviewed-narrative-recovery-20261018');
  const generatedPath = path.join(directory, 'generated-proof/local-generated-revision.json');
  const generated = JSON.parse(fs.readFileSync(generatedPath));
  const input = generated.narrative_input;
  const pin = file => ({ path: file, sha256: hash(fs.readFileSync(file)) });
  const configuration = { release: { directory,
    workspace_file: path.join(root, '.extract-runs/phase1c-preview-parent-v9.json'),
    scope_key: 'metsera-original-reviewed', label: 'Metsera, three reviewed facts', binding: {
      workspace_sha256: 'fe5170fca373c140db3a758bcaa99db3c942ae37bcfc070eddbef981316942b3',
      source_bundle_sha256: '9395f41fac88e2abc6e6960eeec2a696b9e4e7e09024eeed585bd0f1827d9868',
      source_bundle_id: 'local-source-bundle:e4c501cc4256b56c47bdd87f9adad901f905dd9df097b6c8393ad91f04a7aebb',
      analysis_run_id: 'analysis-run:60b2f2b91548019c4e11ce1ae55dfdd1cf1118396650eb676f300878027de49a',
      analysis_snapshot_id: input.analysis_snapshot_id, transaction_id: input.transaction_id,
      storyline_release_id: input.storyline_release_id,
      background_section_id: 'background-section:13a112080c84c9ee0d7ea5e18a8c2e4baffc286fff7b03c7b16640b279ea16a2'
    } }, generated: pin(generatedPath), edits: [pin(path.join(directory, 'generated-proof/edited-proof.json'))],
    assessments: [pin(path.join(root, '.extract-runs/metsera-narrative-support-review-execution-20261018/assessment.json'))],
    expected_head_id: 'narrative-revision:d32b5fbc99bb0f0f1573acd40df23e58116ad8fb02a5040f6abe3074fadde39c' };
  const f = fixture(t);
  const sourceDirectory = path.join(f.base, 'source'); fs.mkdirSync(sourceDirectory);
  fs.copyFileSync(path.join(directory, 'local-source-bundle.json'), path.join(sourceDirectory, 'local-source-bundle.json'));
  configuration.release.directory = sourceDirectory;
  const workspace = path.join(f.base, 'workspace.json');
  fs.copyFileSync(configuration.release.workspace_file, workspace); configuration.release.workspace_file = workspace;
  for (const [index, row] of [configuration.generated, ...configuration.edits, ...configuration.assessments].entries()) {
    const target = path.join(f.base, `input-${index}.json`); fs.copyFileSync(row.path, target); row.path = target;
  }
  const compiled = await prepareCompiledSavedNarrative({ rootDirectory: f.temporary, configuration });
  const bytes = JSON.stringify(compiled); fs.writeFileSync(path.join(f.base, 'compiled.json'), bytes);
  const selected = { ...env, STORYLINES_SAVED_NARRATIVE_COMPILED_SHA256: hash(bytes) };
  const res = response();
  const loaded = await loadSavedNarrativePage({ req, res, env: selected, rootDirectory: f.temporary });
  assert.equal(loaded.props.authenticationRequired, false);
  assert.deepEqual(loaded.props.narrative, compiled.narrative);
  assert.match(res.headers['Cache-Control'], /no-store/);
  const narrative = loaded.props.narrative;
  const html = render(narrative);
  for (const source of narrative.evidence) assert(html.includes(escaped(source.quotation)));
  for (const revision of narrative.revisions) {
    assert.equal(revision.support_status, 'DRAFT');
    for (const assertion of revision.assertions) assert(html.includes(escaped(assertion.text)));
  }
  const [current, previous] = html.split('<summary>Earlier wording</summary>');
  assert.match(current, /machine check found no issues/);
  assert.match(previous, /Generated draft.*No machine check is saved for this version/s);
  assert.doesNotMatch(previous, /machine check found no issues/);
  assert.match(html, /Based on 3 reviewed facts only/);
  assert.match(html, /not a complete deal summary.*wording remains a draft/s);
  assert.match(html, /not human approval or a review of the complete Background/);
  assert.match(html, /2 selected source passages processed/);
  assert.match(html, /1 excluded items/); assert.match(html, /deferred/);
  assert.doesNotMatch(html, /<(?:button|form|input|textarea)\b|generation_provenance|request_digest|actor_id/);
  const issues = structuredClone(narrative);
  const check = issues.support.find(row => row.is_current_head).assessments[0];
  check.outcome = 'ISSUES_FOUND'; check.fact_coverage[0].outcome = 'NOT_COVERED';
  check.fact_coverage[0].explanation = 'Test-only omitted fact explanation';
  check.fact_coverage[0].evidence_span_ids = [narrative.evidence[0].evidence_span_id];
  const issueHtml = render(issues);
  assert.match(issueHtml, /machine check found issues/);
  assert.match(issueHtml, /Fact needing attention.*Test-only omitted fact explanation/s);
  check.outcome = 'REQUIRES_REVIEW'; assert.match(render(issues), /machine check needs review/);
  fs.appendFileSync(workspace, ' ');
  const stale = response();
  assert.deepEqual(await loadSavedNarrativePage({ req, res: stale, env: selected, rootDirectory: f.temporary }),
    { props: { authenticationRequired: false, narrative: null } });
  assert.equal(stale.statusCode, 503);
});

test('summary page delegates server loading and shows authentication or fail-closed content', async () => {
  const filename = path.join(root, '../pages/storylines/summary.js');
  const { code } = require('next/dist/build/swc').transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, disableNextSsg: true, jsc: { parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } }, target: 'es2020' }, module: { type: 'commonjs' }
  });
  const loaded = new Module(filename, module); loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  let received;
  loaded.require = name => name === '../../storylines/lib/server/saved-narrative-page.js'
    ? { loadSavedNarrativePage: async input => { received = input; return { notFound: true }; } }
    : name === 'next/head' || name.includes('ProductNavigation') ? () => null
      : name.endsWith('.css') ? {} : module.require(name.startsWith('.') ? path.resolve(path.dirname(filename), name) : name);
  loaded._compile(code, filename);
  const context = { req, res: response(), query: {} };
  assert.deepEqual(await loaded.exports.getServerSideProps(context), { notFound: true });
  assert.deepEqual(received, context);
  const page = props => renderToStaticMarkup(React.createElement(loaded.exports.default, props));
  assert.match(page({ authenticationRequired: true, narrative: null }), /Reviewer access required/);
  const unavailable = page({ authenticationRequired: false, narrative: null });
  assert.match(unavailable, /Summary unavailable.*No substitute version is shown/s);
  assert.doesNotMatch(unavailable, /<(?:button|form|input|textarea)\b/);
});

test('browser page bundle excludes private saved-reader and authentication modules', () => {
  const filename = path.join(root, '../pages/storylines/summary.js');
  const { code } = require('next/dist/build/swc').transformSync(fs.readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } }, target: 'es2020' }, module: { type: 'commonjs' }
  });
  assert.doesNotMatch(code, /saved-narrative-page|saved-release-narrative|compiled-saved-narrative|phase1b-review-route/);
});

test('compiled selection requires authentication and refuses missing, changed, ambiguous or invalid hash packages', async t => {
  const f = fixture(t);
  const selected = { ...env, STORYLINES_SAVED_NARRATIVE_COMPILED_SHA256: hash('{}') };
  const denied = response();
  assert.deepEqual(await loadSavedNarrativePage({ req: { headers: {} }, res: denied,
    env: selected, rootDirectory: f.temporary }),
  { props: { authenticationRequired: true, narrative: null } });
  assert.equal(denied.statusCode, 401);
  for (const state of ['missing', 'tampered', 'invalid-hash', 'ambiguous']) {
    if (state === 'tampered') fs.writeFileSync(path.join(f.base, 'compiled.json'), '{"changed":true}');
    const res = response();
    const selectedEnv = state === 'invalid-hash' ? { ...selected, STORYLINES_SAVED_NARRATIVE_COMPILED_SHA256: 'invalid' }
      : state === 'ambiguous' ? { ...selected, STORYLINES_SAVED_NARRATIVE_SHA256: 'a'.repeat(64) } : selected;
    assert.deepEqual(await loadSavedNarrativePage({ req, res, env: selectedEnv, rootDirectory: f.temporary }),
    { props: { authenticationRequired: false, narrative: null } });
    assert.equal(res.statusCode, 503); assert.match(res.headers['Cache-Control'], /no-store/);
  }
});
