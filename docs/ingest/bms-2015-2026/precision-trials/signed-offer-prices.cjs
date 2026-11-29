'use strict';

// Usage: node signed-offer-prices.cjs <intake-directory>
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const evidence = require('../evidence-index.json');
const root = path.resolve(process.env.PRECISION_CHECKOUT || path.join(__dirname, '../../../..'));
const resolver = path.join(root, 'lib/product/source-context');
const active = require(resolver);
process.env.PRECISION_INTERVENTION = 'offer-price-recital';
require('./intervention.cjs');
const withoutOfferRecital = require(resolver);

const sections = [
  ['2seventy-bio', '3.5', '$5.00', [4837, 5324]],
  ['rayzebio', '2.5', '$62.50', [3926, 4394]],
  ['turning-point-therapeutics', '2.5', '$76.00', [4024, 4543]],
  ['myokardia', '2.01', '$225.00'],
  ['karuna-therapeutics', '2.1', '$330.00'],
  ['celgene', '2.03', '$50.00'],
  ['mirati-therapeutics', '1.5', '$58.00'],
  ['mirati-therapeutics', '1.8', '$58.00'],
];

const results = sections.map(([deal, reference, price, expectedRange]) => {
  const read = kind => JSON.parse(gunzipSync(fs.readFileSync(path.join(process.argv[2], deal, kind + '.json.gz'))));
  const sourceDocument = read('source');
  const agreementStructure = read('structure');
  const pin = evidence.deals.find(entry => entry.deal === deal);
  const bytes = Buffer.from(sourceDocument.canonical_text);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), pin.canonical_text_sha256);
  const nodeId = agreementStructure.nodes.find(node => node.reference === reference).node_id;
  const args = { sourceDocument, agreementStructure, nodeId };
  const baseline = withoutOfferRecital.buildSourceClosure(args);
  const current = active.buildSourceClosure(args);
  const added = current.spans.filter(span => !baseline.spans.some(other => other.span_id === span.span_id));
  const priceVisible = closure => closure.spans.some(span => span.exact_text.includes(price));
  if (expectedRange) {
    assert.equal(priceVisible(baseline), false);
    assert.equal(priceVisible(current), true);
    assert.deepEqual(added.map(span => [span.start_byte, span.end_byte]), [expectedRange]);
    assert.equal(added[0].exact_text, bytes.subarray(...expectedRange).toString());
    assert.match(added[0].exact_text, /cash tender offer .*outstanding shares of Company Common Stock/);
    assert.ok(added[0].exact_text.includes(' for ' + price + ' per '));
  } else {
    assert.equal(current.source_closure_id, baseline.source_closure_id);
    assert.equal(priceVisible(current), reference !== '1.8');
  }
  return { deal, reference, price, source_hash: pin.canonical_text_sha256,
    baseline_price_visible: priceVisible(baseline), current_price_visible: priceVisible(current),
    identical_closure: baseline.source_closure_id === current.source_closure_id,
    supplementary_ranges: added.map(span => [span.start_byte, span.end_byte]),
    supplementary_bytes: added.reduce((sum, span) => sum + span.end_byte - span.start_byte, 0) };
});
console.log(JSON.stringify(results, null, 2));
