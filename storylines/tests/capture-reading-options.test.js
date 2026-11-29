'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {captureOptions,REVISION,ARCHIVE,ROUTE,API}=require('../scripts/experiments/capture-e739-reading-archive.cjs');
test('custom capture title is exact while the legacy entry remains byte-identical',()=>{
  const {captureTitleEntry}=require('../scripts/experiments/capture-e739-reading-archive.cjs');
  const entry="document.title=(view.charAt(0).toUpperCase()+view.slice(1))+' · Metsera / Pfizer';";
  assert.equal(captureTitleEntry(entry,'Saved preview'),entry.replace('document.title=(',"document.title='Saved preview · '+("));
  for(const view of ['timeline','process','documents']){
    const document={};
    Function('document','view',captureTitleEntry(entry,'Corpus - Metsera / Pfizer'))(document,view);
    assert.equal(document.title,'Corpus - Metsera / Pfizer');
  }
});
test('legacy capture defaults remain exact and do not recapture saved archive bytes',()=>{
  assert.deepEqual(captureOptions(),{revision:REVISION,archive:ARCHIVE,route:ROUTE,api:API,read_only:false,search_route:null,title:'Saved preview'});
  assert.equal(REVISION,'e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12');
  assert.equal(ARCHIVE,'.extract-runs/reading-archive-e739-20260914');
});
test('a new named read-only snapshot has an explicit revision and independent routes and folder',()=>{
  const options={revision:'a'.repeat(64),archive:'.extract-runs/reading-archive-final-20260914',route:'/storylines/admin/preview/metsera-pfizer',
    api:'/api/storylines/reading-final-snapshot',read_only:true,title:'Metsera / Pfizer'};
  assert.deepEqual(captureOptions(options),{...options,search_route:null});
  assert.throws(()=>captureOptions({...options,archive:ARCHIVE}),/ORIGINAL_TARGET_RESERVED/);
  assert.throws(()=>captureOptions({...options,api:API}),/ORIGINAL_ROUTE_RESERVED/);
  for(const change of [{revision:'latest'},{archive:'../elsewhere'},{archive:'.extract-runs/a/../../other'},
    {route:'https://elsewhere.example'},{api:'/api//other'},{read_only:'true'},{unknown:true}])
    assert.throws(()=>captureOptions({...options,...change}),/OPTIONS_INVALID/);
});
test('read-only output disables comment persistence without altering the old capture API',()=>{
  const source=fs.readFileSync(require.resolve('../scripts/experiments/capture-e739-reading-archive.cjs'),'utf8');
  assert.ok(source.includes('persistNotes:${!read_only}'));
  assert.ok(source.includes('readonlyNotes:true,hideSearch:'));
  assert.ok(source.includes("notes:read_only?{state:'READ_ONLY_NO_WRITES'}"));
  assert.ok(source.includes('capture(inputOptions={})'));
});
