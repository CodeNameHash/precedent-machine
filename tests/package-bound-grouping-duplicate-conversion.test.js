'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
test('multiple duplicate citations preserve all other grouping fields and require matching retained edges',()=>{
  const {assertDuplicateRemovals}=require('../scripts/experiments/package-bound-grouping-duplicate-conversion.cjs');
  const quote=id=>({record_id:id,evidence_span_id:'span-'+id,source_unit_id:'source',quotation:'Exact '+id});
  const decoded={decisions:[{record_id:'a',disposition:'CONTEXT',owner_record_id:null,evidence:[quote('a'),quote('b')],uncertainty:[]},
    {record_id:'c',disposition:'CONTEXT',owner_record_id:null,evidence:[quote('c'),quote('d')],uncertainty:[]},
    {record_id:'held',disposition:'UNRESOLVED',owner_record_id:null,evidence:[],uncertainty:['Held']}],
    context_edges:[{event_anchor_record_id:'b',context_record_id:'a',evidence:[quote('a'),quote('b')]},
      {event_anchor_record_id:'d',context_record_id:'c',evidence:[quote('c'),quote('d')]}],reference_resolutions:[],fact_acceptance:false};
  const output=structuredClone(decoded);output.decisions[0].evidence.pop();output.decisions[1].evidence.pop();
  const converted={output,validation:{structural_state:'PASS'},receipt:{changes:[0,1].map(i=>({
    path:`decisions[${i}].evidence[1]`,operation:'REMOVE_DUPLICATE_EDGE_CITATION',original:decoded.decisions[i].evidence[1],
    retained_at:`context_edges[${i}].evidence`})),source_semantics:'NOT_CHECKED',selected_fact_mutations:0,human_review:'NOT_REVIEWED',fact_acceptance:false}};
  assert.doesNotThrow(()=>assertDuplicateRemovals(decoded,converted));
  for(const change of [x=>x.output.decisions[2].disposition='SEPARATE',x=>x.output.decisions[0].owner_record_id='b',
    x=>x.output.reference_resolutions.push({state:'PROPOSED_TARGETS'}),x=>x.output.decisions[2].uncertainty=[],
    x=>x.output.context_edges[0].evidence[1].quotation='changed',x=>x.receipt.changes[0].original.quotation='changed',
    x=>x.receipt.changes[0].retained_at='context_edges[1].evidence',x=>x.receipt.changes.push(x.receipt.changes[0]),
    x=>x.receipt.changes=[],x=>x.receipt.changes[0].operation='OTHER']){
    const altered=structuredClone(converted);change(altered);assert.throws(()=>assertDuplicateRemovals(decoded,altered));
  }
});
