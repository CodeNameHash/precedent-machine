const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');

test('W1-2 prototype exposes every required workflow without pretending it is live', () => {
  const prototype = read('../pages/storylines/admin/prototype/deal-workflows.js');

  [
    'documents',
    'sale-process',
    'deal-terms',
    'closing-status',
    'opinions-projections',
    'management-interests',
    'cross-deal',
    'access-boundary'
  ].forEach((view) => assert.match(prototype, new RegExp(`'${view}'`)));

  assert.match(prototype, /Historical fixture snapshot as at 30 September 2025/);
  assert.match(prototype, /does not simulate a sign-in or session/);
  assert.match(prototype, /W3C implements the real internal authentication/);
  assert.match(prototype, /No live POST, no review queue, no persistence/);
  assert.match(prototype, /Variant A is the approval candidate/);
  assert.match(prototype, /function viewSupportsVariants\(view\)/);
  assert.match(prototype, /if \(!viewSupportsVariants\(view\) && variant !== 'A'\) update\(view, 'A'\);/);
  assert.match(prototype, /This workflow stays on Variant A\. Documents and Sale Process are the only variant-tested views\./);
});

test('static approval shell retains the approved hierarchy and labels inactive controls', () => {
  const preview = read('public/prototypes/metsera-pfizer-overview-preview.html');

  [
    'Target',
    'Acquirer',
    'Economics',
    'Structure',
    'Legal deal points',
    'Governed attention facts',
    'Details',
    'Deal terms',
    'Sale process',
    'Open evidence',
    'Search is not active in this fixture',
    'Comparison and watch controls are not active in this fixture',
    'Closed:&lt;/strong&gt; 13 Nov 2025'
  ].forEach((text) => assert.ok(preview.includes(text), `missing ${text}`));

  assert.ok(!preview.includes('Search all deals'));
  assert.ok(!preview.includes('Watch changes</button>'));
});
