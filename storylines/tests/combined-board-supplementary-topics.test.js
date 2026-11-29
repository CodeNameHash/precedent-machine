'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {contentId}=require('../lib/storylines/phase0-analysis');
const {prepareSupplementaryBoardTopics:prepare}=require('../lib/server/combined-board-supplementary-topics');
const {supplementaryBoardTopics}=require('../components/storylines/supplementary-board-topics');
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const compiledFile=path.join(__dirname,'../.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json');
const oldFile=path.join(__dirname,'../.extract-runs/compiled-private-readers-20261018/metsera-board-premiums.json');
const hasArtifacts=fs.existsSync(compiledFile)&&fs.existsSync(oldFile);
const compiled=hasArtifacts?JSON.parse(fs.readFileSync(compiledFile,'utf8')):null;
const review=require('../server-data/metsera-board-valuations-supplementary-topics-review.json');
function fixture(){
  const selected=structuredClone(review),eventId=selected.entries[0].event_id;
  const source={index:22,source_unit_id:'synthetic-source',text:selected.entries.map(row=>row.quotation).join('\n')};
  const detail={event:{event_id:eventId,kind:'BOARD'},binding:{reading_revision:'synthetic'},
    display_claims:selected.entries.map(row=>structuredClone(row.claim)),
    fallback:{owned_records:selected.entries.map(row=>({concept_id:row.record_ref.concept_id,status:'STATED',
      value:structuredClone(row.record_value),references:row.claim.references.filter(ref=>ref.record_ref.record_id===row.record_ref.record_id)}))},
    evidence_bank:selected.entries.map(row=>({evidence_span_id:row.evidence_span_id,source_index:22,
      source_unit_id:source.source_unit_id,quotation:row.quotation}))};
  selected.reading_revision='synthetic';
  for(const row of selected.entries)row.source={index:22,source_unit_id:source.source_unit_id,
    sha256:createHash('sha256').update(source.text).digest('hex')};
  const input={preview:{revision:'synthetic',draft:{events:[{id:eventId,card:{kind:'board'}}]}},details:[detail],
    sources:Array.from({length:23},(_,index)=>index===22?source:{index,text:''}),review:selected};
  reseal(input);return input;
}
function reseal(input){
  for(const row of input.review.entries){const d=input.details.find(d=>d.event.event_id===row.event_id);
    delete d.detail_id;d.detail_id=contentId('combined-event-detail',d);row.detail_id=d.detail_id;}
  delete input.review.review_id;input.review.review_id=contentId('supplementary-board-topic-review',input.review);
}
test('synthetic checked topics retain exact claims, source and saved taxonomy',()=>{
  const input=fixture(),before=JSON.stringify(input),result=prepare(input);
  const rows=result[review.entries[0].event_id].supplementary_board_topics;
  assert.deepEqual(rows.map(row=>[row.topic_id,row.parent_topic_id]),[
    ['preliminary_analysis','adviser_analysis'],['forecasts',null]]);
  assert(rows.every(row=>row.source_units.length===1&&row.source_units[0]===22));
  assert.equal(JSON.stringify(input),before);
  assert.equal(Object.keys(result).length,1);
});
test('stale, altered, held, foreign-owned and changed source evidence fail closed',()=>{
  for(const change of [i=>i.preview.revision='old',i=>i.sources[22].text+=' changed',
    i=>i.review.entries[0].claim.text+=' changed',i=>i.review.entries[0].quotation='Requested preliminary financial analyses',
    i=>i.review.entries[0].label='Final financial analyses',i=>i.review.entries.push(i.review.entries[0]),
    i=>{const row=i.review.entries[0],d=i.details.find(d=>d.event.event_id===row.event_id);
      d.fallback.owned_records.find(r=>r.references.some(ref=>ref.record_ref.record_id===row.record_ref.record_id)).held_fields=['subject'];},
    i=>{const row=i.review.entries[0],d=i.details.find(d=>d.event.event_id===row.event_id);
      d.fallback.owned_records.find(r=>r.references.some(ref=>ref.record_ref.record_id===row.record_ref.record_id)).references[0].owner_event_id='other';}]){
    const input=fixture();change(input);reseal(input);assert.throws(()=>prepare(input),/BOARD_SUPPLEMENTARY_TOPIC_REVIEW_INVALID/);
  }
});
test('a request to provide preliminary analyses is not a delivered analysis tag',()=>{
  const input=fixture(),d=input.details[0],row=input.review.entries[0];
  const claim=d.display_claims[0],record=d.fallback.owned_records[0];
  claim.text='The Board requested preliminary financial analyses at its next meeting.';
  claim.references[0].record_ref.concept_id='governance.decision';
  record.concept_id='governance.decision';record.value={decision_action:claim.text};
  record.references=structuredClone(claim.references);
  Object.assign(row,{claim:structuredClone(claim),record_ref:claim.references[0].record_ref,record_value:record.value});
  input.review.entries=[row];reseal(input);
  assert.throws(()=>prepare(input),/BOARD_SUPPLEMENTARY_TOPIC_REVIEW_INVALID/);
});
test('filter metadata requires the exact event and revision and valid unique topics',()=>{
  const input=fixture(),events=input.preview.draft.events;
  const presentation={events:prepare(input)},revision=input.preview.revision;
  assert.deepEqual(supplementaryBoardTopics(events,presentation,revision).map(row=>row.topic_id),
    ['preliminary_analysis','forecasts']);
  assert.deepEqual(supplementaryBoardTopics(events,presentation,'stale'),[]);
  assert.deepEqual(supplementaryBoardTopics([{...events[0],card:{kind:'proposal'}}],presentation,revision),[]);
  for(const mutate of [rows=>{rows[0].event_id='foreign';},rows=>rows.push(rows[0]),
    rows=>{rows[0].source_units=[-1];},rows=>{rows[0].topic_id='unsupported';}]){
    const changed=structuredClone(presentation);
    mutate(changed.events[events[0].id].supplementary_board_topics);
    assert.deepEqual(supplementaryBoardTopics(events,changed,revision),[]);
  }
});
test('current page and event demand share supplementary tags, old revisions do not inherit them',{skip:!hasArtifacts},async()=>{
  const R=require('../lib/server/registered-combined-reading-runtime'),runtime=R.createRegisteredCombinedReadingRuntime();
  const r=R.METSERA_BOARD_VALUATIONS_20261018,s=R.selectionOf(r),page=(await runtime.readPage(s)).preview;
  const eventId=review.entries[0].event_id,rows=supplementaryBoardTopics(page.draft.events,page.presentation,page.revision);
  assert.equal(rows.length,2);assert.equal(supplementaryBoardTopics(page.draft.events,page.presentation,'stale').length,0);
  assert.deepEqual(page.draft.events.map(e=>e.card),compiled.preview.draft.events.map(e=>e.card));
  assert.deepEqual(page.viewSelections,compiled.preview.viewSelections);
  const response=await runtime.demand(s,{mode:'events',revision:r.reading_revision,preview_id:r.preview_id,event_id:eventId});
  assert.deepEqual(response.events[0].presentation.supplementary_board_topics,rows);
  const old=(await runtime.readPage(R.selectionOf(R.METSERA_BOARD_PREMIUMS_20261018))).preview;
  assert.deepEqual(supplementaryBoardTopics(old.draft.events,old.presentation,old.revision),[]);
});
test('Board filter offers both tags and selects only the supported August13 meeting',{skip:!hasArtifacts},async()=>{
  const R=require('../lib/server/registered-combined-reading-runtime');
  const preview=(await R.createRegisteredCombinedReadingRuntime().readPage(R.selectionOf(R.METSERA_BOARD_VALUATIONS_20261018))).preview;
  const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),cheerio=require('cheerio');
  const css=require.extensions['.css'],state=React.useState;
  try{
    require.extensions['.css']=module=>{module.exports={};};
    const {LawyerReadingAccount}=require('../components/storylines/LawyerReadingAccount');
    const props={...preview,sourceUnits:[],styles:{},dealName:'Metsera / Pfizer',view:'board'};
    const all=cheerio.load(renderToStaticMarkup(React.createElement(LawyerReadingAccount,props)));
    assert.equal(all('select[aria-label="Board topic"] option[value="preliminary_analysis"]').text(),'Financial analyses: Preliminary');
    assert.equal(all('select[aria-label="Board topic"] option[value="forecasts"]').text(),'Forecasts');
    let selectedIndex=0;
    React.useState=initial=>state(selectedIndex++===0?{type:'event',id:review.entries[0].event_id}:initial);
    const opened=cheerio.load(renderToStaticMarkup(React.createElement(LawyerReadingAccount,{...props,demand:null})));
    const topics=opened('[aria-label="Meeting topics"]');
    assert(topics.text().includes('Financial analyses: Preliminary'));
    assert(topics.text().includes('Forecasts'));
    assert.equal(topics.find('summary[aria-label="Source for Financial analyses: Preliminary"]').length,1);
    assert.equal(topics.find('summary[aria-label="Source for Forecasts"]').length,1);
    for(const topic of ['preliminary_analysis','forecasts']){
      let index=0,tree;
      const changed=new Map();
      React.useState=initial=>{
        const slot=index++,[value]=state(changed.has(slot)?changed.get(slot):initial);
        return [value,next=>changed.set(slot,next)];
      };
      const render=()=>{
        index=0;
        return cheerio.load(renderToStaticMarkup(React.createElement(()=>{
          tree=LawyerReadingAccount(props);return tree;
        })));
      };
      const controls=node=>!React.isValidElement(node)?[]:[
        ...(node.type==='select'&&node.props['aria-label']==='Board topic'?[node]:[]),
        ...React.Children.toArray(node.props.children).flatMap(controls)];
      render();
      const matches=controls(tree);assert.equal(matches.length,1);
      matches[0].props.onChange({target:{value:topic}});
      const filtered=render();
      assert.equal(filtered('select[aria-label="Board topic"] option:selected').val(),topic);
      assert.equal(filtered('input[aria-label="Attendee contains"]').val(),'');
      assert.equal(filtered('article[id^="lawyer-event-"]').length,1);
      assert.equal(filtered('article[id^="lawyer-event-"]').attr('id'),'lawyer-event-'+review.entries[0].event_id);
    }
  }finally{React.useState=state;if(css)require.extensions['.css']=css;else delete require.extensions['.css'];}
});
