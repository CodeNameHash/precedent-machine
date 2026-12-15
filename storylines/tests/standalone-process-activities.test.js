'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
require.extensions['.css']=module=>{module.exports=new Proxy({},{get:(_target,key)=>key});};
const {StandaloneActivities,checkedStandaloneActivities,LawyerProcessView,groupStandaloneActivities}=require('../components/storylines/LawyerProcessView');
const row={record_id:'draft-correction-record:test',text:'Members periodically consulted with management.',period:'periodically',known_participants:['Members','management'],conditions:[],reported_count:null,count_qualifier:'UNKNOWN',source_units:[33]};
test('identical source activity displays once while retaining both records and participant subsets',()=>{
 const rows=[row,{...row,record_id:'second',known_participants:['another participant']}],before=structuredClone(rows),groups=groupStandaloneActivities(rows);
 assert.equal(groups.length,1);assert.deepEqual(groups[0].record_ids,[row.record_id,'second']);assert.deepEqual(groups[0].records,rows);assert.deepEqual(rows,before);
 const html=renderToStaticMarkup(React.createElement(StandaloneActivities,{rows}));assert.equal(html.match(/<details/g).length,1);assert(html.includes('second'));
 const filtered=rows.filter(r=>r.known_participants.includes('another participant'));assert.deepEqual(groupStandaloneActivities(filtered)[0].record_ids,['second']);
 for(const patch of [{source_units:[34]},{period:'Later'},{conditions:['Only if requested']},{reported_count:1},{count_qualifier:'EXACT'},{text:'Different source text.'}])assert.equal(groupStandaloneActivities([row,{...rows[1],...patch}]).length,2);
});
test('standalone activity has native keyboard details and source button, without a timeline owner or count',()=>{
 const rows=checkedStandaloneActivities([row],'current','current'),calls=[];
 const element=StandaloneActivities({rows,onSourceIndex:index=>calls.push(index)});
 const html=renderToStaticMarkup(element);assert.match(html,/<details/);assert.match(html,/<summary>periodically<\/summary>/);assert.match(html,/<button type="button">Source passage 34<\/button>/);assert(!html.includes('Source-backed draft activity'));assert(!html.includes('event_id'));
 const articles=element.props.children[1];const buttons=articles[0].props.children[3];buttons[0].props.onClick();assert.deepEqual(calls,[33]);
});
test('standalone activities remain visible with totals and no participant lanes',()=>{
 const totals={schema:'aggregate-process-reading/1',reading_id:'current',fact_acceptance:false,publication:false,source_units:[{source_unit_id:'unit',document_id:'doc',text_sha256:'hash',text:'Three parties.'}],process_summaries:[{summary_id:'total',status:'DRAFT',placement:'PROCESS_SUMMARY_ONLY',source:{source_unit_id:'unit',document_id:'doc',text_sha256:'hash'},quotation:'Three parties.',value:{activity_description:'Three parties.',reported_count:3,count_qualifier:'EXACT',count_unit:'PARTIES',period:null,known_participants:[],conditions:[]}}]};
 const html=renderToStaticMarkup(React.createElement(LawyerProcessView,{draft:{events:[]},selections:[],readingRevision:'current',standaloneActivityRevision:'current',standaloneActivities:[row],processSummaryReading:totals}));
 assert.match(html,/Members periodically consulted/);assert.match(html,/Three parties/);
 assert(html.indexOf('Three parties')<html.indexOf('Members periodically consulted'));
});
test('standalone activity refuses stale rows, invented count, owner and invalid source index',()=>{
 assert.deepEqual(checkedStandaloneActivities([row],'old','current'),[]);
 for(const patch of [{reported_count:2},{event_id:'guessed'},{document_record_id:'guessed'},{source_units:[-1]},{source_units:['33']}])assert.deepEqual(checkedStandaloneActivities([{...row,...patch}],'current','current'),[]);
});
test('standalone display follows source order with stable ties without changing saved rows or dates',()=>{
 const rows=[{...row,record_id:'late',period:'January 2021',source_units:[33]},{...row,record_id:'early-a',period:'September to November 2020',source_units:[14,12]},{...row,record_id:'early-b',period:'September 14 and 15, 2020',source_units:[12]}],original=structuredClone(rows);
 const element=StandaloneActivities({rows,onSourceIndex:()=>{}}),details=element.props.children[1];assert.deepEqual(details.map(item=>item.props['data-standalone-activity']),['early-a','early-b','late']);assert.deepEqual(rows,original);
 assert.deepEqual(details.map(item=>item.props.children[0].props.children),[rows[1].period,rows[2].period,rows[0].period]);assert.deepEqual(details[0].props.children[3].map(button=>button.props.children),['Source passage 15','Source passage 13']);
});
