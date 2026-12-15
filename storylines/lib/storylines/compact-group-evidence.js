'use strict';

const {isDeepStrictEqual}=require('node:util');
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const keys=(value,expected)=>object(value)&&Object.keys(value).sort().join()===expected.slice().sort().join();
const DECODER_VERSION='shared-evidence-expansion/3';

function combineSupportOrigins(entries) {
  const grouped=new Map();
  for(const entry of entries) {
    const field=entry.origin==='PRIOR_CONTEXT'?'evidence_span_ids':
      ['CURRENT_UNIT','CURRENT_GROUP'].includes(entry.origin)?'citations':null;
    if(!field||!keys(entry,['origin',field])||!Array.isArray(entry[field])||!entry[field].length) {
      throw Error('COMPACT_SUPPORT_INVALID');
    }
    if(grouped.has(entry.origin))grouped.get(entry.origin)[field].push(...structuredClone(entry[field]));
    else grouped.set(entry.origin,structuredClone(entry));
  }
  return [...grouped.values()].map(entry=>{
    const field=entry.origin==='PRIOR_CONTEXT'?'evidence_span_ids':'citations';
    entry[field]=entry[field].filter((value,index,values)=>
      values.findIndex(other=>isDeepStrictEqual(value,other))===index);
    return entry;
  });
}

function compactBatchEvidence(output) {
  if(!keys(output,['group_outputs'])||!Array.isArray(output.group_outputs))throw Error('COMPACT_BATCH_INVALID');
  return {group_outputs:output.group_outputs.map(group=>{
    if(!keys(group,['structural_group_id','output'])||!keys(group.output,['candidates','unresolved_references','member_coverage'])
      ||!Array.isArray(group.output.candidates))throw Error('COMPACT_GROUP_INVALID');
    const evidence_definitions={},references=new Map();
    const candidates=group.output.candidates.map(candidate=>{
      if(!object(candidate.field_evidence))throw Error('COMPACT_FIELD_EVIDENCE_INVALID');
      const field_evidence=Object.fromEntries(Object.entries(candidate.field_evidence).map(([field,entry])=>{
        if(!keys(entry,['support'])||!Array.isArray(entry.support)||!entry.support.length)throw Error('COMPACT_FIELD_EVIDENCE_INVALID');
        const supports=entry.support;
        return [field,supports.map(support=>{
          if(!object(support))throw Error('COMPACT_SUPPORT_INVALID');
          const key=JSON.stringify(support);
          if(!references.has(key)){
            const ref='q'+(references.size+1);references.set(key,ref);evidence_definitions[ref]=structuredClone(support);
          }
          return references.get(key);
        })];
      }));
      return {...structuredClone(candidate),field_evidence};
    });
    return {structural_group_id:group.structural_group_id,
      output:{...structuredClone(group.output),candidates,evidence_definitions}};
  })};
}

function expandBatchEvidence(output) {
  if(!keys(output,['group_outputs'])||!Array.isArray(output.group_outputs))throw Error('COMPACT_BATCH_INVALID');
  return {group_outputs:output.group_outputs.map(group=>{
    if(!keys(group,['structural_group_id','output'])||!keys(group.output,
      ['candidates','unresolved_references','member_coverage','evidence_definitions'])
      ||!Array.isArray(group.output.candidates)||!object(group.output.evidence_definitions))throw Error('COMPACT_GROUP_INVALID');
    const definitions=group.output.evidence_definitions,used=new Set();
    if(Object.keys(definitions).length>2000||Object.entries(definitions).some(([key,value])=>
      !/^q[1-9][0-9]*$/.test(key)||!object(value)))throw Error('COMPACT_DEFINITION_INVALID');
    const candidates=group.output.candidates.map(candidate=>{
      if(!object(candidate.field_evidence))throw Error('COMPACT_FIELD_EVIDENCE_INVALID');
      const field_evidence=Object.fromEntries(Object.entries(candidate.field_evidence).map(([field,refs])=>{
        if(!Array.isArray(refs)||!refs.length||new Set(refs).size!==refs.length
          ||refs.some(ref=>typeof ref!=='string'||!Object.hasOwn(definitions,ref)))throw Error('COMPACT_REFERENCE_INVALID');
        return [field,{support:combineSupportOrigins(refs.map(ref=>{used.add(ref);return definitions[ref];}))}];
      }));
      return {...structuredClone(candidate),field_evidence};
    });
    if(used.size!==Object.keys(definitions).length)throw Error('COMPACT_UNUSED_EVIDENCE');
    return {structural_group_id:group.structural_group_id,output:{candidates,
      unresolved_references:structuredClone(group.output.unresolved_references),
      member_coverage:structuredClone(group.output.member_coverage)}};
  })};
}

module.exports={compactBatchEvidence,expandBatchEvidence,DECODER_VERSION};
