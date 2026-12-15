'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {loadReviewedSummaryInput}=require('../scripts/experiments/load-reviewed-summary-input.cjs');
test('summary input refuses outside or symlinked evidence directories before loading data',async()=>{
 await assert.rejects(loadReviewedSummaryInput({baseline_directory:'/tmp',source_directory:'/tmp',outline_directory:'/tmp'}),/SUMMARY_INPUT_PATH/);
 const base=path.resolve(__dirname,'../.extract-runs');fs.mkdirSync(base,{recursive:true});const temp=fs.mkdtempSync(path.join(base,'summary-loader-test-'));
 try{const link=path.join(temp,'alias');fs.symlinkSync(temp,link);
  await assert.rejects(loadReviewedSummaryInput({baseline_directory:link,source_directory:temp,outline_directory:temp}),/SUMMARY_INPUT_SYMLINK/);
 }finally{fs.rmSync(temp,{recursive:true});}
});
test('summary input refuses changed saved reading bytes before source or model work',async()=>{
 const base=path.resolve(__dirname,'../.extract-runs');fs.mkdirSync(base,{recursive:true});const temp=fs.mkdtempSync(path.join(base,'summary-loader-test-'));
 try{for(const [name,value]of Object.entries({reading:{},basis:{},receipt:{reading_sha256:'0'.repeat(64),basis_sha256:'0'.repeat(64)}}))fs.writeFileSync(path.join(temp,name+'.json'),JSON.stringify(value));
  await assert.rejects(loadReviewedSummaryInput({baseline_directory:temp,source_directory:temp,outline_directory:temp}));
 }finally{fs.rmSync(temp,{recursive:true});}
});
