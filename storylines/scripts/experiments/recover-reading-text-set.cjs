'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {validateCombinedReadingGeneration,readingOutputWords}=require('../../lib/server/combined-reading-generation');
const {saveExclusive}=require('./run-metsera-output-pilot.cjs');
const ROOT=path.resolve(__dirname,'../..'),sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const LEGACY={
  "request": "combined-reading-generation-request:def98f779dd4f16875cb9599aae8f668a933ba995aa6a1a676ad7d3b4405796b",
  "parent": "55bc97423976b9bce1000ce8c8ef1d225c619c8beaa800dd25bbc51392c707fc",
  "successor": "6934bff1b8fe07f89e3c3518f24208e5056fc7dee3e4ca295df27fc728d3c5e4",
  "changes": [
    {
      "event_id": "occurrence:d64524d5e37e33bef9463940027997039389c0c0d565b67a60882fc690045b30",
      "section": "title",
      "before": "Bidder B holds at $38.00 per share",
      "after": "Bidder B holds at $38.00"
    },
    {
      "event_id": "occurrence:441af2163c9e019de974870281f4f2fbe5f68ffd91761de18156a21d38ecfb39",
      "section": "title",
      "before": "Johnson & Johnson proposes contingent $43.00 price",
      "after": "Johnson & Johnson proposes $43.00"
    },
    {
      "event_id": "occurrence:3536f4bd0b06adf65ac579592f500f257a1692960afbb0093c3c9e66fbf46482",
      "section": "title",
      "before": "Johnson & Johnson visits trial sites",
      "after": "Clinical-trial site visits"
    },
    {
      "event_id": "occurrence:aecf985cf265d794220522056dfa400813dae6c1ace2b674ec65c50214780d4a",
      "section": "title",
      "before": "Bidder A makes third supplemental request",
      "after": "Bidder A requests further diligence"
    },
    {
      "event_id": "occurrence:d64524d5e37e33bef9463940027997039389c0c0d565b67a60882fc690045b30",
      "section": "summary",
      "before": "Bidder B called $38.00 per share its best and final price, with the offer still subject to conditions in its February 19 letter.",
      "after": "Bidder B called $38.00 per share best and final, still subject to its February 19 letter’s conditions."
    },
    {
      "event_id": "occurrence:dd6616660b176bce47f8a88f2cd070c63e4fc1c725190565d2ce22804eda19b6",
      "section": "summary",
      "before": "The Board directed Merrill Lynch to tell Johnson & Johnson that another bidder was further along in due diligence.",
      "after": "The Board directed Merrill Lynch to tell Johnson & Johnson another bidder was further along in diligence."
    },
    {
      "event_id": "occurrence:07a9f9793ed5b6db748f6cacb1234dc07ac61147af072bd6497320aea65b6e01",
      "section": "summary",
      "before": "Merrill Lynch told Johnson & Johnson that another bidder was further along in due diligence.",
      "after": "Merrill Lynch told Johnson & Johnson another bidder was further along in diligence."
    },
    {
      "event_id": "occurrence:67f74f6b1edf3403bb28e3f0713c793fe34b6a0c3db039be75f23be725a384e5",
      "section": "summary",
      "before": "The Board directed continued negotiations and diligence with Bidder B and Johnson & Johnson, while requiring remaining buyers to submit formal bids and merger agreements to stay in the process.",
      "after": "The Board directed Bidder B/J&J negotiations and diligence; remaining buyers needed formal bids and merger agreements to continue."
    }
  ]
};
const APPROVED=[{...LEGACY,validation_error:'COMBINED_READING_GENERATION_ACCOUNT_WORD_BUDGET_EXCEEDED',
  before_words:{card_words:200,title_words:48,summary_words:141,detail_words:389},
  after_words:{card_words:170,title_words:40,summary_words:119,detail_words:359}},
  ...require('./approved-bms-reading-text-recoveries.json')];
function approvedFor(request){
  const rows=APPROVED.filter(row=>row.request===request.request_id);
  assert.equal(rows.length,1,'UNAPPROVED_EXACT_TEXT_RECOVERY');return rows[0];
}
function detailTarget(event,change,approved){
  assert.equal(approved.request,'combined-reading-generation-request:e4441aa373550721b74cf16a5277fceac569af0ebf6f48ae2305a473d02ccd09');
  assert.equal(approved.parent,'178b17b048ff6266da4c5d126a63de74cef3cc9cea0334a4743b3b8092334419');
  assert.deepEqual(change,{
    event_id:'occurrence:98ddd6a472ec3b97a5ce98c7d17926ff60d1ddc98775270f447c075d679b346c',
    section:'detail',detail_section:'decisions',detail_index:0,
    before:'The Board instructed Mirati management to tell BMS that Mirati would engage only if BMS improved its offer to $82.00 per share.',
    after:'The Board instructed Mirati management to tell BMS that Mirati would be willing to engage if BMS improved its offer to $82.00 per share.'
  },'UNAPPROVED_DETAIL_TEXT_RECOVERY');
  return event.detail.decisions[0];
}
function successor(raw,request){
  const approved=approvedFor(request);assert.equal(sha(raw),approved.parent);
  assert.throws(()=>validateCombinedReadingGeneration(raw,request),e=>e.message===approved.validation_error);
  assert.deepEqual(readingOutputWords(raw,request),approved.before_words);
  const output=structuredClone(raw);
  for(const change of approved.changes){
    const event=output.proposed_claims.find(row=>row.event_id===change.event_id);assert(event);
    assert(['title','summary','detail'].includes(change.section));
    const item=change.section==='title'?event.title:change.section==='detail'
      ?detailTarget(event,change,approved):event.summary[change.summary_index??0];
    assert.equal(item.text,change.before);item.text=change.after;
  }
  assert.equal(sha(output),approved.successor);
  assert.deepEqual(readingOutputWords(output,request),approved.after_words);
  validateCombinedReadingGeneration(output,request);return output;
}
function verifyTextSet(raw,output,request,receipt){
  const approved=approvedFor(request);
  const {recovery_id,...body}=receipt;assert.equal(recovery_id,contentId('combined-reading-exact-text-set-recovery',body));
  assert.equal(receipt.schema,'combined-reading-exact-text-set-recovery/1');assert.equal(receipt.request_id,approved.request);
  assert.equal(receipt.parent_output_sha256,sha(raw));assert.equal(receipt.successor_output_sha256,sha(output));
  assert.equal(receipt.human_review,'NOT_REVIEWED');assert.equal(receipt.fact_acceptance,false);assert.equal(receipt.provider_calls,0);
  assert.equal(receipt.source_semantics,'AGENT_SOURCE_REVIEWED');
  assert.deepEqual(output,successor(raw,request),'Only the exact approved text changes are permitted');
  assert.deepEqual(receipt.changes,approved.changes);
  assert.deepEqual(receipt.word_counts,{before:readingOutputWords(raw,request),after:readingOutputWords(output,request),budget:request.reading_budget.batch});
}
function recover(directory){
  directory=path.resolve(ROOT,directory);assert(directory.startsWith(path.join(ROOT,'.extract-runs')+path.sep));assert.equal(fs.realpathSync(directory),directory);
  const read=name=>JSON.parse(fs.readFileSync(path.join(directory,name))),request=read('request.json'),raw=read('generation.decoded.json').output,failure=read('generation.failure.json');
  const approved=approvedFor(request);assert.equal(failure.error,approved.validation_error);
  const output=successor(raw,request),body={schema:'combined-reading-exact-text-set-recovery/1',request_id:request.request_id,generation_id:failure.generation_id,
    parent_output_sha256:sha(raw),successor_output_sha256:sha(output),changes:approved.changes,
    word_counts:{before:readingOutputWords(raw,request),after:readingOutputWords(output,request),budget:request.reading_budget.batch},
    rationale:approved.changes.some(change=>change.section==='detail')
      ?'Exact independently source-reviewed text compression and one pinned source-qualification correction. The source states willingness to engage if BMS improves its offer, not an exclusive prerequisite. All references, selected facts, ownership, roles, economic amounts and other detail remain unchanged.'
      :approved.request===LEGACY.request?'Exact source-reviewed compression of four titles and four summaries. All detail, references, selected facts, parties and conditions are unchanged. Per-share price remains explicit. The conditional price and third-request details remain explicit in unchanged source-bound detail.':'Exact independently source-reviewed title and summary compression. All references, selected facts, ownership, roles and full detail remain unchanged. Each economic amount, form, per-share basis, deadline and controlling condition remains explicit.',
    source_semantics:'AGENT_SOURCE_REVIEWED',human_review:'NOT_REVIEWED',fact_acceptance:false,provider_calls:0};
  const receipt={...body,recovery_id:contentId('combined-reading-exact-text-set-recovery',body)};verifyTextSet(raw,output,request,receipt);
  saveExclusive(path.join(directory,'generation.successor.json'),output);saveExclusive(path.join(directory,'generation.text-set-recovery.json'),receipt);
  return {recovery_id:receipt.recovery_id,word_counts:receipt.word_counts};
}
module.exports={recover,successor,verifyTextSet};
if(require.main===module)console.log(JSON.stringify(recover(process.argv[2])));
