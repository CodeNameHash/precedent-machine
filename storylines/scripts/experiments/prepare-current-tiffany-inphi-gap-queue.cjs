'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
const specs=[
 ['Tiffany','tiffany-oct28-detail',50,'eeec7d309da9960f1304491de688d6a0a1b6bfde6ba7ddf1fd9b6d1c41ab615a',['e0e68c0f'],'HELD_DEPENDENCY','Preserve the full Board instruction and all qualifications; replace only the wrong-concept proposal reference through a separately checked reference route. Exact negotiation already exists.'],
 ['Tiffany','tiffany-oct28-detail',133,'867e034a219da3c79cd3f2c44323bf17decb9b199a247c38fb6d9f501c46124e',['b79fcece'],'HELD_DEPENDENCY','Preserve settlement exploration alongside litigation; separately review the jointly discussed price as negotiation, without bidder ownership or acceptance, then correct only its reference.'],
 ['Tiffany','tiffany-oct28-detail',138,'046abc6120073634b4f8350061d170086ff3f58139019c34011a72c071f95333',['685a26c4'],'HELD_FACT','Inspect the exact retained audit reason. If format-only, use its existing checked correction path. Preserve oral delivery versus later written confirmation, excluded shares and all qualifications. Attach only to this meeting.'],
 ['Inphi','inphi-source-qualifications',60,'8a7c847a736389f3aa2bb777080c27f62debd0cc830ee270a4fb6f05e391275f',['48e21fcc','ce7f0f9e'],'HELD_FACT_CLASSIFICATION','Review updates as meeting-owned reporting, not invented advice. Keep Qatalyst diligence status and Pillsbury negotiation/open-issue update distinct; no substantive recommendation is disclosed.']
];
const queue=specs.map(([deal,key,index,event,prefixes,classification,remedy],priority)=>{
 const basisFile='.extract-runs/'+key+'-preview-20261019/basis.json',compiledFile='.extract-runs/'+key+'-compiled-20261019/compiled.json';
 const b=JSON.parse(fs.readFileSync(basisFile)),c=JSON.parse(fs.readFileSync(compiledFile));
 const source=c.sources.find(s=>s.index===index);assert(source);
 const records=prefixes.map(p=>{const r=b.fact_account.records.filter(r=>r.record_ref.record_id.startsWith('candidate:'+p));assert.equal(r.length,1);return r[0];});
 const owner=b.event_account.events.find(e=>e.event_id==='occurrence:'+event);assert(owner);
 return {priority:priority+1,deal,classification,reading_revision:c.preview.revision,basis_file:basisFile,source,owner_event_id:owner.event_id,owner_anchor:owner.anchor,records,remedy,missing_extraction:false};
});
const result={schema:'current-reader-material-coverage-queue/2',scope:'Bounded remaining material topics in current Tiffany and Inphi readers, not complete source coverage certification.',queue,previous_queue:'.extract-runs/current-reader-material-coverage-queue-20261019.json',previous_four_topics_now_locally_represented:true,provider_calls:0,human_acceptance:false,publication:false};
fs.writeFileSync('.extract-runs/current-tiffany-inphi-material-coverage-queue-20261019-v2.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({cases:queue.length,provider_calls:0}));
