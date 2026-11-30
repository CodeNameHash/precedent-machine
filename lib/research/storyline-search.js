const {readFileSync} = require('node:fs');
const path = require('node:path');
const {gunzipSync} = require('node:zlib');
const {createHash} = require('node:crypto');
const {isDeepStrictEqual} = require('node:util');
const {storyKeys} = require('./native-deal-links');
const manifest = require('./story-readings/manifest.json');
const {verifyAndFreezeSearchIndex} = require('./native-search/index-query');
const {runLocalSearch} = require('./native-search/read-query');
const runtimes = new Map();

function getSearchRuntime(deal) {
  if (!Object.hasOwn(storyKeys, deal)) return null;
  if (runtimes.has(deal)) return runtimes.get(deal);
  const key = storyKeys[deal];
  const pin = Object.values(manifest).find(entry => entry.key === key);
  const bytes = readFileSync(path.join(process.cwd(),'lib/research/private/storyline-search',key+'.json.gz'));
  if (createHash('sha256').update(bytes).digest('hex') !== pin.input_sha256['prepared-search-inputs/'+key+'.json.gz']) throw Error('SEARCH_SOURCE_CHANGED');
  const {metadata,question,selection} = JSON.parse(gunzipSync(bytes,{maxOutputLength:16*1024*1024}));
  if (selection.reading_revision !== pin.reading_revision || selection.transaction_id !== pin.transaction_id ||
      question.index.index_id !== metadata.indexId || !isDeepStrictEqual(metadata.requestContext, selection)) throw Error('SEARCH_SOURCE_CHANGED');
  verifyAndFreezeSearchIndex(question.index);
  const events = new Set(question.index.events.map(event => event.event_id));
  function check(selected) {
    if (!isDeepStrictEqual(selected,selection)) throw Error('SEARCH_SELECTION_MISMATCH');
  }
  function eventHref(id) {
    if (!events.has(id)) throw Error('SEARCH_RESULT_EVENT_MISMATCH');
    return '/research/seed?' + new URLSearchParams({deal,section:'process',view:'timeline',event:id});
  }
  const runtime = {
    selection,
    metadata(selected) { check(selected); return structuredClone(metadata); },
    questionInput(selected) { check(selected); return structuredClone(question); },
    async search(selected,input) {
      check(selected);
      const result = await runLocalSearch(input,{prepared:question});
      if (result.kind === 'OWNER_EVENT') result.preview_link = eventHref(result.event.event_id);
      for (const row of result.results || []) if (row.kind === 'OWNER_EVENT') row.preview_link = eventHref(row.id);
      const response = {...result,registration_id:question.registration_id,binding_id:question.binding_id};
      if (Buffer.byteLength(JSON.stringify(response)) > 250000) throw Error('SEARCH_RESPONSE_TOO_LARGE');
      return response;
    },
  };
  runtimes.set(deal,runtime);
  return runtime;
}

module.exports = {getSearchRuntime};
