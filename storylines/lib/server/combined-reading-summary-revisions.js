'use strict';
const {isDeepStrictEqual}=require('node:util');
const key=ref=>`${ref?.window_id}\0${ref?.candidate_ref}`;
function applyReadingSummaryRevisions(entries,artifact) {
  if(artifact?.schema!=='proposed-lawyer-reading-summary-revisions/1'||artifact.fact_acceptance!==false
    ||artifact.human_review!==false||!Array.isArray(artifact.revisions))throw Error('READING_SUMMARY_REVISION_INVALID');
  const result=structuredClone(entries),seen=new Set();
  for(const revision of artifact.revisions) {
    const entry=result.find(row=>key(row.anchor)===key(revision.anchor)),p=revision.path;
    const title=Array.isArray(p)&&p.length===2&&p[0]==='title_claim'&&p[1]==='text';
    const term=Array.isArray(p)&&p.length===4&&p[0]==='proposal_rows'&&Number.isInteger(p[1])&&p[1]>=0&&p[2]==='claim'&&p[3]==='text';
    if(!entry||(!title&&!term)||typeof revision.replacement!=='string'
      ||!revision.replacement.trim()||!Array.isArray(revision.source_indices))throw Error('READING_SUMMARY_REVISION_TARGET_INVALID');
    const id=key(revision.anchor)+'\0'+p.join('.'),claim=title?entry.title_claim:entry.proposal_rows?.[p[1]]?.claim;
    if(seen.has(id)||claim?.text!==revision.expected
      ||!isDeepStrictEqual(claim.source_indices,revision.source_indices))throw Error('READING_SUMMARY_REVISION_BASE_CHANGED');
    seen.add(id);claim.text=revision.replacement;
  }
  return result;
}
module.exports={applyReadingSummaryRevisions};
