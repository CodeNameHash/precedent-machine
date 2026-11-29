'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { prepare } = require('../scripts/experiments/prepare-metsera-proposal-development.cjs');
const { modelRequestDigest } = require('../lib/storylines/phase1a-model-provider');
const { verifyQuotation } = require('../lib/storylines/phase1a-analysis');

test('fresh proposal requests use current API and explicit source-only prior evidence without provider calls', async () => {
  const file = path.resolve('.extract-runs/metsera-phase2-development-g79B5n/local-source-bundle.json');
  const before = fs.readFileSync(file);
  const result = await prepare();
  assert.equal(result.provider_calls, 0);
  assert.equal(result.profile.version, '2.3.0');
  assert.equal(result.prompt_version, '1.2.0');
  assert.deepEqual(result.cases.map(item => item.id), ['pfizer', 'party2']);
  for (const item of result.cases) {
    assert.equal(item.request.request_digest, modelRequestDigest(item.request));
    assert.equal(item.request.prompt_template.version, '1.2.0');
    assert.equal(item.request.section_context.candidates.length, 0);
    assert.equal(item.request.source_unit.text, item.source.current.text);
    const supplied = item.request.section_context.prior_source_evidence.sources;
    assert.equal(supplied.length, item.source.prior.length);
    supplied.forEach((record, index) => {
      assert.deepEqual(record.evidence, verifyQuotation(item.source.prior[index], item.source.prior[index].text));
      assert(item.source.prior[index].end_byte < item.source.current.start_byte);
    });
    assert.equal(Object.hasOwn(item.request, 'expected'), false);
    for (const check of item.expected.material_checks) assert(!JSON.stringify(item.request).includes(check));
    assert(item.expected.material_checks.some(check => check.includes('UPFRONT')));
    assert(item.execution.provider_invocation.output_contract_digest);
  }
  assert.equal(result.source_sha256, createHash('sha256').update(before).digest('hex'));
  assert.deepEqual(fs.readFileSync(file), before);
});
