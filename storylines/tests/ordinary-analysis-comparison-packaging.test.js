const test = require('node:test');
const assert = require('node:assert/strict');

const config = { experimental: { outputFileTracingIncludes: require('../next-file-tracing').includes } };
const { COMPARISON_PACKAGE_RELATIVE_PATH }
  = require('../lib/server/ordinary-analysis-comparison-runtime');

test('both comparison server routes trace the fixed private package path', () => {
  const includes = config.experimental.outputFileTracingIncludes;
  assert.equal(COMPARISON_PACKAGE_RELATIVE_PATH,
    'server-data/ordinary-analysis-comparison/comparison-package.json');
  // The whole package directory: the future comparison package and the saved
  // one-member readiness package (compiled-availability.json and its inputs).
  const directory = ['server-data/ordinary-analysis-comparison/**'];
  assert.equal(COMPARISON_PACKAGE_RELATIVE_PATH.startsWith(directory[0].slice(0, -2)), true);
  assert.deepEqual(includes['/storylines/compare'], directory);
  assert.deepEqual(includes['/api/storylines/analysis-comparison'], directory);
  assert.equal(COMPARISON_PACKAGE_RELATIVE_PATH.startsWith('public/'), false);
  assert.doesNotMatch(COMPARISON_PACKAGE_RELATIVE_PATH, /[*?[\]{}]/);
});
