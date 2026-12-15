'use strict';

// Verify a worker checkout using its own production provider configuration,
// draft builder and contracts. Only its transport is intercepted.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {gunzipSync} = require('node:zlib');
const {decode} = require('../compare-span-encodings');
const inventory = require('./results.json');

function upstreamAnswer(request, family) {
  if (request.call_kind === 'ROUTING') {
    return {families:[family], disposition:'FAMILY_ASSIGNED', rationale:'Fixed audit route',
      deterministic_disagreements:request.deterministic_family_evidence.filter(item => item.section_family !== family)
        .map(item => ({family_key:item.section_family, reason:'Fixed audit route'}))};
  }
  assert.equal(request.call_kind,'RESIDUAL');
  return {paragraphs:request.paragraphs.map(p => ({source_span_id:p.source_span_id,
    disposition:'KNOWN_FAMILY', family_keys:[family], rationale:'Fixed audit disposition'}))};
}
async function main(checkout, prepared) {
  if (!checkout || !prepared) throw Error('Usage: node check-engine.js <worker-checkout> <prepared-sec-directory>');
  const load = file => require(path.resolve(checkout,file));
  const {buildAgreementSectionDraft,LONG_SECTION_SPLIT} = load('lib/product/agreement-draft');
  const {createClaudeCliProductModel} = load('lib/product/claude-cli-model');
  const {CLAUDE_CLI_SONNET_MODEL_CONFIG,CLAUDE_CLI_COMPACT_MODEL_CONFIG,requestProfileFor} = load('lib/product/product-model-config');
  const legalSchema = load('contracts/product/legal-schema.v2.json');
  const tableShapes = load('contracts/product/table-shapes.v3.json');
  const expectedSizes = inventory.methods.find(m => m.id === 'exact-text').cases;
  for (const item of inventory.sources) {
    const read = name => JSON.parse(gunzipSync(fs.readFileSync(path.join(prepared,item.deal,name+'.json.gz'))));
    const sourceDocument = read('source'), agreementStructure = read('structure');
    assert.equal(sourceDocument.raw_sha256,item.raw_sha256);
    assert.equal(sourceDocument.canonical_text_sha256,item.canonical_sha256);
    const node = agreementStructure.nodes.find(n => n.kind==='SECTION' && n.reference===item.section);
    const runs = [];
    for (const modelConfig of [CLAUDE_CLI_SONNET_MODEL_CONFIG,CLAUDE_CLI_COMPACT_MODEL_CONFIG]) {
      const stop = Error('Captured extraction input'), stages = [];
      const client = {messages:{async create(wire) {
        const message = JSON.parse(wire.messages[0].content);
        stages.push({message,system:wire.system});
        if (message.call_kind === 'EXTRACTION') throw stop;
        return {claude_completion:{status:'COMPLETE',subtype:'success'}, usage:{input_tokens:0,output_tokens:0},
          content:[{type:'text',text:JSON.stringify(upstreamAnswer(message,item.family))}]};
      }}};
      const model = createClaudeCliProductModel({modelConfig,client});
      const draft = buildAgreementSectionDraft({sourceDocument,agreementStructure,node,model,legalSchema,tableShapes,
        requestProfile:requestProfileFor(modelConfig),longSectionSplit:LONG_SECTION_SPLIT});
      await assert.rejects(draft,error => error === stop);
      runs.push(stages);
    }
    const [inline,compact] = runs;
    assert.deepEqual(inline.map(r => r.message.call_kind),['ROUTING','RESIDUAL','EXTRACTION']);
    assert.deepEqual(inline.slice(0,2),compact.slice(0,2));
    assert.deepEqual(decode(compact[2].message), inline[2].message);
    const bytes = row => Buffer.byteLength(row.system)+Buffer.byteLength(JSON.stringify(row.message));
    const expected = expectedSizes.find(c => c.deal === item.deal);
    assert.equal(bytes(inline[2]),expected.baseline_bytes,item.deal);
    assert.equal(bytes(compact[2]),expected.candidate_bytes,item.deal);
    console.log(JSON.stringify({deal:item.deal,section:item.section,inline:bytes(inline[2]),compact:bytes(compact[2]),exact_round_trip:true}));
  }
}
if (require.main === module) main(...process.argv.slice(2)).catch(error => {console.error(error);process.exitCode=1;});
