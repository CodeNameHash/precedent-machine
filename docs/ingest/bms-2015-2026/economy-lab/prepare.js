'use strict';

// Rebuild the lab input from locally downloaded original SEC exhibits. Use
// source-verification.json for public URLs; this script cannot make a request.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {gzipSync}=require('node:zlib');
const {createSecIntakeAdapter}=require('../../../../lib/product/sec-intake');
const {buildAgreementStructure}=require('../../../../lib/product/agreement-structure');
const filings=require('../source-verification.json');

async function prepare(rawDir,outDir) {
  if (!rawDir || !outDir) throw Error('Usage: node prepare.js <raw-source-directory> <new-output-directory>');
  fs.mkdirSync(outDir);
  for(const filing of filings) {
    const raw=fs.readFileSync(path.join(rawDir,filing.target,'raw.htm'));
    const fetchImpl=async url=>{
      assert.equal(url,filing.url);
      return {url:filing.url,status:200,headers:new Headers({'content-type':'text/html'}),arrayBuffer:async()=>raw};
    };
    const adapter=createSecIntakeAdapter({fetchImpl,clock:()=> '2026-11-29T00:00:00.000Z'});
    const source=await adapter.intake({url:filing.url});
    assert.equal(source.raw_sha256,filing.document_sha256);
    assert.equal(source.canonical_text_sha256,filing.canonical_sha256);
    const dest=path.join(outDir,filing.target);
    fs.mkdirSync(dest);
    fs.writeFileSync(path.join(dest,'source.json.gz'),gzipSync(JSON.stringify(source)));
    fs.writeFileSync(path.join(dest,'structure.json.gz'),gzipSync(JSON.stringify(buildAgreementStructure(source))));
    fs.writeFileSync(path.join(dest,'canonical.txt'),source.canonical_text);
  }
}
if (require.main===module) prepare(...process.argv.slice(2)).catch(e=>{console.error(e);process.exitCode=1;});
