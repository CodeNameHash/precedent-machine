const test = require('node:test');
const assert = require('node:assert/strict');

const config = { experimental: { outputFileTracingIncludes: require('../next-file-tracing').includes } };

const EXPECTED_PRIVATE_FILES = [
  'server-data/metsera-phase1c-process/local-source-bundle.json',
  'server-data/metsera-phase1c-process/analysis/phase1a-analysis.json',
  'server-data/metsera-phase1c-process/analysis/candidate-source-audit.json'
];

test('review routes trace only the three private process records without changing existing rules', () => {
  const includes = config.experimental.outputFileTracingIncludes;
  assert.deepEqual(includes['/api/storylines/review'], EXPECTED_PRIVATE_FILES);
  assert.deepEqual(includes['/storylines/admin/storyline-review'], EXPECTED_PRIVATE_FILES);
  for (const file of EXPECTED_PRIVATE_FILES) {
    assert.equal(file.startsWith('public/'), false);
    assert.doesNotMatch(file, /[*?[\]{}]/);
  }
  // Every Sale Process route carries the root marker and the files read
  // through the root resolver; no rule applies to the host's own routes.
  assert.equal(includes['/**'], undefined);
  for (const route of ['/storylines', '/storylines/**', '/api/storylines/**']) {
    for (const file of ['lib/root.js', 'lib/query-nl/**', 'lib/query-ir/**', 'db/seeds/vocab/**']) {
      assert(includes[route].includes(file), `${route} must ship ${file}`);
    }
  }
  assert.deepEqual(includes['/storylines/admin/launch-plan'], ['docs/core/PLAN.md']);
  assert.deepEqual(includes['/storylines/admin/programme'], [
    'docs/core/ROADMAP.json',
    'docs/core/FEATURES.json',
    'docs/workstreams/**',
    'docs/reports/programme-change-proposal.json',
    'docs/reports/w9-tranche-plan.json',
    'docs/reports/w9-completion-evidence.json',
    'docs/reports/w9-tranches/**',
    'docs/reports/w13-tranche-plan.json',
    'docs/reports/w13-completion-evidence.json',
    'docs/reports/w13-tranches/**'
  ]);
});
