'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createOrdinaryAnalysisResultFixture } = require('./helpers/ordinary-analysis-result-fixture');
const { DISCLOSURE_PROCESS_PROFILE } = require('../lib/storylines/phase2-disclosure-profile');
const { PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE }
  = require('../lib/storylines/phase1c-candidate-source-audit');
const { prepareOrdinaryAnalysisResultPackage } = require('../lib/server/ordinary-analysis-result-package');
const { createOrdinaryAnalysisResultDelivery } = require('../lib/server/ordinary-analysis-result-delivery');

test('opt-in immutable package reuse avoids repeated downloads but checks receipt and local bytes', async t => {
  const saved = await createOrdinaryAnalysisResultFixture(t);
  const directory = path.join(saved.root, 'package');
  const cacheDirectory = path.join(saved.root, 'cache');
  fs.mkdirSync(cacheDirectory, { mode: 0o700 });
  const profiles = { extractionProfile: DISCLOSURE_PROCESS_PROFILE,
    sourceAuditProfile: PHASE2_CONCEPT_FIT_SOURCE_AUDIT_PROFILE };
  const receipt = await prepareOrdinaryAnalysisResultPackage({ job: saved.job,
    sourceDirectory: saved.sourceDirectory, outputDirectory: directory, ...profiles });
  const files = new Map();
  const reads = [];
  let activeObjectReads = 0;
  let maximumObjectReads = 0;
  const storage = {
    async read({ key }) {
      reads.push(key);
      if (key.startsWith('objects/')) {
        activeObjectReads += 1;
        maximumObjectReads = Math.max(maximumObjectReads, activeObjectReads);
        await Promise.resolve();
        activeObjectReads -= 1;
      }
      return files.has(key) ? Buffer.from(files.get(key)) : null;
    },
    async put({ key, bytes }) { files.set(key, Buffer.from(bytes)); }
  };
  const delivery = createOrdinaryAnalysisResultDelivery({ storage, cacheDirectory,
    reuseVerifiedPackages: true });
  const input = { job: saved.job, receipt, directory, ...profiles };
  await delivery.publish(input);
  const first = await delivery.open(input);
  assert.equal(maximumObjectReads, 3);
  first.release();
  const second = await delivery.open(input);
  assert.equal(reads.filter(key => key.startsWith('objects/')).length, 3);
  assert.equal(reads.filter(key => key.startsWith('jobs/')).length, 2);
  assert.deepEqual(second.receipt, receipt);
  assert.equal(second.directory, first.directory);
  second.release();
  const receiptKey = reads.find(key => key.startsWith('jobs/'));
  const receiptBytes = files.get(receiptKey);
  files.delete(receiptKey);
  assert.equal(await delivery.open(input), null);
  files.set(receiptKey, receiptBytes);
  fs.appendFileSync(path.join(first.directory, receipt.files[0].relative_path), '\n');
  await assert.rejects(delivery.open(input), /FILE_MISMATCH/);
});
