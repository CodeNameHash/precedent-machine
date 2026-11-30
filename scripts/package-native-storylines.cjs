'use strict';

// Usage: node scripts/package-native-storylines.cjs /path/to/original/storylines
// Build only the editions registered to an exact transaction in this release.
const fs = require('node:fs');
const path = require('node:path');
const { gzipSync, gunzipSync } = require('node:zlib');
const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');
const pins = require('../lib/research/story-readings/manifest.json');
const { storyKeys } = require('../lib/research/native-deal-links');

function readChecked(filename, digest) {
  const bytes = fs.readFileSync(filename);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), digest, filename);
  return JSON.parse(bytes);
}

async function main() {
  if (!process.argv[2]) throw Error('Pass the original Storylines source directory.');
  const source = path.resolve(process.argv[2]);
  const destination = path.resolve(__dirname, '../lib/research/private/storylines');
  process.chdir(source);
  const packages = require(path.join(source, 'lib/server/completed-reading-packages'));
  const catalogue = packages.loadCompletedPackageDescriptors({ repositoryRoot:source });
  fs.mkdirSync(destination, { recursive:true });
  for (const [deal, key] of Object.entries(storyKeys)) {
    const descriptor = catalogue.find(row => row.key === key);
    const selection = descriptor.selection;
    const pin = pins[selection.transaction_id];
    for (const name of Object.keys(selection)) assert.equal(selection[name], pin[name]);
    const summaryPath = 'prepared-process-summaries/'+key+'.json';
    const summary = readChecked(path.join(source,'server-data',summaryPath),pin.input_sha256[summaryPath]);
    assert.deepEqual(summary.selection, selection);
    const directory = path.join(source,descriptor.directory);
    assert.equal(descriptor.receiptSha256, pin.input_sha256[descriptor.directory.replace(/^server-data\//,'')+'/receipt.json']);
    const receipt = readChecked(path.join(directory,'receipt.json'),descriptor.receiptSha256);
    const object = receipt.objects[receipt.compiled.sha256];
    const bytes = gunzipSync(fs.readFileSync(path.join(directory,object.path)));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), receipt.compiled.sha256);
    const compiled = JSON.parse(bytes);
    const runtime = packages.completedReadingRuntimesForSelection(selection).reading;
    const identity = { revision:selection.reading_revision, preview_id:summary.page.binding.preview_id };
    const demand = input => runtime.demand(selection,{...identity,...input});
    const events = {};
    for (const event of summary.page.preview.draft.events) {
      const result = await demand({mode:'events',event_id:event.id});
      events[event.id] = result.events[0];
    }
    const views = {
      process:summary.process,
      documents:summary.documents || await demand({mode:'view',view:'documents'}),
      advisers:await demand({mode:'view',view:'advisers'}),
    };
    const payloads = {
      page:{...summary.page,selection,processSummary:views.process},
      detail:{events,views,sourceUnits:compiled.sources.map(({index,text})=>({index,text})),
        paragraphs:compiled.source_paragraphs},
    };
    for (const [part,payload] of Object.entries(payloads)) {
      fs.writeFileSync(path.join(destination,deal+'-'+part+'.json.gz'),gzipSync(JSON.stringify(payload)));
    }
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
