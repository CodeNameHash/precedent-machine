'use strict';

// Optional node --require observer for the repository's Modiv recorded-provider
// test. The fixture selects the provider, makes the calls and validates Review.
const {createHash} = require('node:crypto');
const path = require('node:path');
const drafts = require(path.resolve('lib/product/agreement-draft'));
const build = drafts.buildAgreementDraft;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

drafts.buildAgreementDraft = async function measuredDraft(input) {
  const cpu = process.cpuUsage(), started = performance.now();
  const result = await build(input);
  const wallMs = Math.round(performance.now()-started);
  const spent = process.cpuUsage(cpu);
  console.log('FULL_DRAFT_MEASUREMENT ' + JSON.stringify({
    source_sha256:input.sourceDocument.canonical_text_sha256,
    sections:result.totals.substantive_sections, proposals:result.proposals.length, model_calls:result.model_calls.length,
    draft_id:result.draft_analysis_id, digest:digest(result), proposals_sha256:digest(result.proposals), issues_sha256:digest(result.issues),
    cpu_ms:Math.round((spent.user+spent.system)/1000), wall_ms:wallMs,
  }));
  return result;
};
