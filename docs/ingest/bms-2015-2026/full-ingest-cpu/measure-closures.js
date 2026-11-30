'use strict';

// Measure the actual closure, model-facing projection and residual list for
// every substantive section of one pinned agreement in the named checkout.
const fs = require('node:fs');
const path = require('node:path');
const {gunzipSync} = require('node:zlib');
const {createHash} = require('node:crypto');
const assert = require('node:assert/strict');

function measure(checkout, prepared, target) {
  const {buildSourceClosure, substantiveSections, residualParagraphSpans, sourceClosureForModel}
    = require(path.resolve(checkout, 'lib/product/source-context'));
  const read = name => JSON.parse(gunzipSync(fs.readFileSync(path.join(prepared,target,name + '.json.gz'))));
  const sourceDocument = read('source'), agreementStructure = read('structure');
  const pin = require('../source-verification.json').find(row => row.target === target);
  assert.equal(sourceDocument.raw_sha256,pin.document_sha256);
  assert.equal(createHash('sha256').update(Buffer.from(sourceDocument.raw_bytes_base64,'base64')).digest('hex'),pin.document_sha256);
  assert.equal(createHash('sha256').update(sourceDocument.canonical_text).digest('hex'),pin.canonical_sha256);
  const digest = createHash('sha256');
  const cpu = process.cpuUsage(), started = performance.now();
  const sections = substantiveSections(agreementStructure);
  let paragraphs = 0;
  for (const node of sections) {
    const closure = buildSourceClosure({sourceDocument,agreementStructure,nodeId:node.node_id});
    const residual = residualParagraphSpans({sourceDocument,closure});
    digest.update(JSON.stringify([closure,sourceClosureForModel(closure),residual]));
    paragraphs += residual.length;
  }
  const spent = process.cpuUsage(cpu);
  return {target,sections:sections.length,paragraphs,digest:digest.digest('hex'),
    cpu_ms:Math.round((spent.user+spent.system)/1000),wall_ms:Math.round(performance.now()-started)};
}

const [checkout,prepared,target] = process.argv.slice(2);
if (!checkout || !prepared || !target) throw Error('Pass the checkout, prepared bundle directory, and target.');
console.log(JSON.stringify(measure(checkout,prepared,target)));
