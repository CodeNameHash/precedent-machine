const test = require('node:test');
const assert = require('node:assert/strict');

const config = { experimental: { outputFileTracingIncludes: require('../next-file-tracing').includes } };
const { COMPARISON_PACKAGE_RELATIVE_PATH }
  = require('../lib/server/ordinary-analysis-comparison-runtime');

test('both comparison server routes trace the fixed private package path', () => {
  const includes = config.experimental.outputFileTracingIncludes;
  assert.equal(COMPARISON_PACKAGE_RELATIVE_PATH,
    'server-data/ordinary-analysis-comparison/comparison-package.json');
  assert.deepEqual(includes['/storylines/compare'], [COMPARISON_PACKAGE_RELATIVE_PATH]);
  assert.deepEqual(includes['/api/storylines/analysis-comparison'],
    [COMPARISON_PACKAGE_RELATIVE_PATH]);
  assert.equal(COMPARISON_PACKAGE_RELATIVE_PATH.startsWith('public/'), false);
  assert.doesNotMatch(COMPARISON_PACKAGE_RELATIVE_PATH, /[*?[\]{}]/);
});
