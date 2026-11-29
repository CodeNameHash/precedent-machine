'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {buildLawyerReadingPrompt} = require('../scripts/experiments/lawyer-reading-output-contract.cjs');

test('the prepared request retains the complete ordered source and labels previous output as draft',()=>{
  const sourceUnits=Object.freeze([Object.freeze({index:0,text:'First paragraph.'}),
    Object.freeze({index:1,text:'Second paragraph, subject to a condition.'})]);
  const previousDraft=Object.freeze({events:[]});
  const prompt=buildLawyerReadingPrompt({sourceUnits,previousDraft,observations:[]});
  assert.ok(prompt.includes('\nBACKGROUND\n'+JSON.stringify(sourceUnits)));
  assert.ok(prompt.includes('\nPREVIOUS_DRAFT\n'+JSON.stringify(previousDraft)));
  assert.match(prompt,/subject to a condition/);
  assert.match(prompt,/The source controls; the previous draft and audit observations may be wrong/);
});

test('unordered or incomplete source indices are refused before a request can be prepared',()=>{
  for(const sourceUnits of [[],[{index:1,text:'Skipped first'}],[{index:0,text:null}]]) {
    assert.throws(()=>buildLawyerReadingPrompt({sourceUnits}),/ORDERED_BACKGROUND_REQUIRED/);
  }
});
