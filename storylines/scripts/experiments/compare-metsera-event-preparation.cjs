'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {contentId}=require('../../lib/storylines/phase0-analysis');
const {hasSelectedFactEvidence}=require('../../lib/storylines/selected-fact-evidence');
const {prepareCombinedEvents}=require('../../lib/server/combined-event-preparation');
const ROOT=path.resolve(__dirname,'../..');
const REVISION='7bbd3bb8db593de101e4c6376e87db9214604a345b5d30384ee56062ae165d6e';

function comparePreparedEvents({preparation,fact_account:facts,proposed_event_account:proposed}) {
  const {event_account_id,...body}=proposed;
  if(event_account_id!==contentId('combined-event-account',body)||body.fact_account_id!==facts.account_id
    ||preparation.fact_account_id!==facts.account_id)throw Error('EVENT_COMPARISON_ACCOUNT_MISMATCH');
  const rows=new Map(facts.records.map(row=>[row.record_ref.record_id,row]));
  const automatic=new Map(preparation.event_account.events.map(event=>[event.anchor.record_ref.record_id,event]));
  const disposition=new Map(preparation.record_dispositions.map(row=>[row.record_ref.record_id,row]));
  const groups=proposed.events.map(event=>{
    for(const selected of [...event.members,...event.context]) {
      const record=rows.get(selected.record_ref.record_id);
      if(!record||!isDeepStrictEqual(selected.record_ref,record.record_ref)
        ||!hasSelectedFactEvidence(selected.evidence_span_ids,record.selected_evidence_span_ids))throw Error('EVENT_COMPARISON_SELECTED_REFERENCE_INVALID');
    }
    const actual=automatic.get(event.anchor.record_ref.record_id),expectedIds=new Set(event.members.map(row=>row.record_ref.record_id));
    const actualIds=new Set((actual?.members||[]).map(row=>row.record_ref.record_id));
    const missing=event.members.filter(row=>!actualIds.has(row.record_ref.record_id)).map(row=>({
      record_ref:row.record_ref,disposition:disposition.get(row.record_ref.record_id),
      unresolved_links:preparation.unresolved_links.filter(link=>link.member.record_ref.record_id===row.record_ref.record_id)
        .map(link=>({proposal_id:link.proposal_id,field_path:link.field_path,reason:link.reason}))}));
    const extra=(actual?.members||[]).filter(row=>!expectedIds.has(row.record_ref.record_id)).map(row=>row.record_ref);
    const status=!actual?'NOT_PREPARED':extra.length?'DIFFERENT_MEMBERSHIP':missing.length?'PARTIAL_OWNERSHIP':
      event.context.length?'OWNERSHIP_REPRODUCED_CONTEXT_PENDING':'FULL_MEMBERSHIP_REPRODUCED';
    return {event_id:event.event_id,anchor:event.anchor.record_ref,status,
      proposed_member_count:event.members.length,automatic_member_count:actual?.members.length||0,
      proposed_context_count:event.context.length,missing_members:missing,extra_members:extra,
      context_refs:event.context.map(row=>row.record_ref)};
  });
  const counts={};for(const group of groups)counts[group.status]=(counts[group.status]||0)+1;
  return {proposed_event_account_id:event_account_id,automatic_event_account_id:preparation.event_account.event_account_id,
    proposed_group_count:groups.length,status_counts:counts,
    ownership_reproduced_count:groups.filter(group=>['FULL_MEMBERSHIP_REPRODUCED','OWNERSHIP_REPRODUCED_CONTEXT_PENDING'].includes(group.status)).length,
    full_membership_reproduced_count:counts.FULL_MEMBERSHIP_REPRODUCED||0,groups,
    limitation:'This compares exact selected-record ownership, not legal correctness or generated prose. Context and non-typed grouping still need source checking.'};
}
function compareMetseraEventPreparation() {
  const file=path.join(ROOT,'.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews',REVISION+'.basis.json');
  const bytes=fs.readFileSync(file),basis=JSON.parse(bytes);
  const preparation=prepareCombinedEvents({fact_account:basis.fact_account,source_account:basis.source_account});
  const comparison=comparePreparedEvents({preparation,fact_account:basis.fact_account,proposed_event_account:basis.event_account});
  return {basis_file:file,basis_sha256:createHash('sha256').update(bytes).digest('hex'),preview_revision:REVISION,
    fact_account_id:basis.fact_account.account_id,source_account_id:basis.fact_account.source_account_id,
    preparation,comparison};
}
if(require.main===module) {
  const args=process.argv.slice(2);if(args.length>1||args.some(arg=>arg!=='--full'))throw Error('EVENT_COMPARISON_ARGUMENT_INVALID');
  const result=compareMetseraEventPreparation();
  console.log(JSON.stringify(args.includes('--full')?result:{basis_file:result.basis_file,basis_sha256:result.basis_sha256,
    preview_revision:result.preview_revision,fact_account_id:result.fact_account_id,source_account_id:result.source_account_id,
    preparation_id:result.preparation.preparation_id,coverage:result.preparation.coverage,
    typed_proof_count:result.preparation.typed_membership_proofs.length,unresolved_link_count:result.preparation.unresolved_links.length,
    comparison:{...result.comparison,groups:result.comparison.groups.map(({event_id,anchor,status,proposed_member_count,automatic_member_count,proposed_context_count})=>
      ({event_id,anchor_record_id:anchor.record_id,anchor_concept:anchor.concept_id,status,proposed_member_count,automatic_member_count,proposed_context_count}))}},null,2));
}
module.exports={comparePreparedEvents,compareMetseraEventPreparation};
