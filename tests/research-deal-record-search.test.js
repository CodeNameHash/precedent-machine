const test = require('node:test');
const assert = require('node:assert/strict');
const {searchSources,fieldHits} = require('../lib/research/deal-record-search');
const {agreementIndex,searchAgreement,searchProcess} = require('../lib/research/deal-record-search-server');
const {storyData}=require('../lib/research/native-story');
const {gunzipSync}=require('node:zlib');
const {readFileSync}=require('node:fs');

test('Apogee search opens the exact matching component and preserves independent UTF-8 passage offsets', () => {
  const release=JSON.parse(gunzipSync(readFileSync('lib/research/private/apogee-release.json.gz')));
  const index=agreementIndex({facts:release.summary.families.flatMap(f=>f.facts),canonicalText:release.canonicalText});
  const hits=searchAgreement('d13',index,'$135.11');
  const target=hits.find(hit=>hit.id==='ead25bfb28ecf7262ff137e439d7b64f95bacc0758551061b6a5566753a3fb2d');
  assert.equal(new URL(target.href,'https://test.local').searchParams.get('component'),'34e40de0c3a08b7a6363be4096b1674404ba9a3f90d0b6a2588038cd4b9e7970');
  const text='Café “Alpha” followed by a literal $3.00 and [end].';
  for (const q of ['$3.00','[end]']) {
    const [hit]=searchAgreement('d13',{claims:[],text},q);
    const query=new URL(hit.href,'https://test.local').searchParams;
    assert.equal(Buffer.from(text).subarray(+query.get('at'),+query.get('end')).toString(),q);
  }
});

test('registered filing search yields real pinned event and paragraph destinations', () => {
  const detail=storyData('d42','detail'), {events,passages}=searchProcess('d42',detail,'strategic');
  assert.ok(events.length && passages.length);
  assert.ok(events.every(hit=>detail.events[new URL(hit.href,'https://test.local').searchParams.get('event')]));
  assert.ok(passages.every(hit=>detail.sourceUnits[new URL(hit.href,'https://test.local').searchParams.get('paragraph')]));
});

test('seed-only search reads existing rows and suppresses duplicate outcomes', () => {
  assert.deepEqual(searchSources('d35'),{agreement:false,process:false});
  const row={id:'r',category:'Economics',label:'Cash',value:'$32',evidence:[{quote:'Cited phrase'}]};
  assert.deepEqual(fieldHits([row,{...row,id:'r2'}],'cited phrase'),[row]);
});

test('the scoped backend keeps the registered filing searchable when signed data is unavailable and rejects a changed registration', async t => {
  const {mkdtempSync,rmSync}=require('node:fs');
  const {tmpdir}=require('node:os');
  const {join}=require('node:path');
  const {DatabaseSync}=require('node:sqlite');
  const {searchDealRecord}=require('../lib/research/deal-record-search-server');
  const dir=mkdtempSync(join(tmpdir(),'record-search-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const filename=join(dir,'cohort.sqlite'),db=new DatabaseSync(filename);
  t.after(()=>db.close());
  db.exec('CREATE TABLE deals(id,target,buyer,announced,links);CREATE TABLE facts(id,deal_id);CREATE TABLE evidence(fact_id);CREATE TABLE source_records(collection,record_key,record)');
  const pin=Object.values(require('../lib/research/story-readings/manifest.json')).find(entry=>entry.key==='metsera');
  const link='/storylines/deals/'+pin.transaction_id+'?'+new URLSearchParams({selection_kind:pin.selection_kind,registration_key:pin.registration_key,reading_revision:pin.reading_revision});
  const row={target:'Metsera, Inc.',acquirer:'Pfizer Inc.',ann:'2025-09-22'};
  db.prepare('INSERT INTO deals VALUES(?,?,?,?,?)').run('d42',row.target,row.acquirer,row.ann,JSON.stringify([{url:link}]));
  db.prepare('INSERT INTO source_records VALUES(?,?,?)').run('deals','d42',JSON.stringify(row));
  const failed=()=>{throw Error('Unavailable');};
  const result=await searchDealRecord(filename,'d42','strategic',failed);
  assert.deepEqual(result.unavailable,['Signed agreement']);
  assert.ok(result.passages.length && result.events.length);
  db.prepare("UPDATE deals SET links='[]'").run();
  const changed=await searchDealRecord(filename,'d42','strategic',failed);
  assert.deepEqual(changed.events,[]);
  assert.deepEqual(changed.unavailable,['Signed agreement','Filing record']);
  assert.equal(await searchDealRecord(filename,'d13','cash',failed),null);
});
