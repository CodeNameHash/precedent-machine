'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), { createHash } = require('node:crypto');
const { contentId } = require('../lib/storylines/phase0-analysis');
const { verifyApprovedSummaryRecovery } = require('../scripts/experiments/approved-summary-recoveries.cjs');
const { recoveredGeneration } = require('../scripts/experiments/assemble-existing-deal-reading-with-summary-recovery.cjs');
const root = path.resolve(__dirname, '..'), sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const cases = ['jnj-intra-cellular-reading-sol-20261101-batch-5', 'jnj-momenta-reading-sol-batch-02-20261101',
  'jnj-ambrx-reading-sol-20261101-batch-5', 'jnj-ambrx-reading-sol-20261101-batch-6', 'jnj-ambrx-reading-sol-20261101-batch-7',
  'jnj-cougar-reading-sol-20261101-batch-2', 'jnj-cougar-reading-sol-20261101-batch-5', 'jnj-ambrx-reading-sol-20261101-batch-11',
  'bms-karuna-reading-sol-20261110/batch-00', 'bms-karuna-reading-sol-20261110/batch-05'];
for (const name of cases) test('only exact reviewed summary correction replays: ' + name, t => {
  const directory = path.join(root, '.extract-runs', name);
  if (!fs.existsSync(path.join(directory, 'generation.summary-limit-recovery.json'))) return t.skip('Private recovery unavailable');
  const read = name => JSON.parse(fs.readFileSync(path.join(directory, name)));
  const request = read('request.json'), raw = read('generation.decoded.json').output,
    output = read('generation.successor.json'), receipt = read('generation.summary-limit-recovery.json');
  const approved = verifyApprovedSummaryRecovery(raw, output, request, receipt);
  approved.after_text = 'caller cannot change the approved case';
  verifyApprovedSummaryRecovery(raw, output, request, receipt);
  const changed = structuredClone(output), changedReceipt = structuredClone(receipt);
  const claim = changed.proposed_claims.find(row => row.event_id === receipt.event_id).summary[receipt.summary_index];
  claim.text = claim.text.replace(/^\S+/, 'False');
  changedReceipt.after = claim; changedReceipt.successor_output_sha256 = sha(changed);
  const {recovery_id, ...body} = changedReceipt;
  changedReceipt.recovery_id = contentId('combined-reading-summary-limit-recovery', body);
  assert.throws(() => verifyApprovedSummaryRecovery(raw, changed, request, changedReceipt), /UNAPPROVED_TEXT/);
  assert.throws(() => verifyApprovedSummaryRecovery(raw, output, {...request,request_id:'other'}), /UNAPPROVED_SUMMARY_RECOVERY_REQUEST/);
  const otherRaw = structuredClone(raw); otherRaw.proposed_claims[0].title.text += ' changed';
  assert.throws(() => verifyApprovedSummaryRecovery(otherRaw, output, request, receipt), /PARENT_CHANGED/);
  assert.throws(() => verifyApprovedSummaryRecovery(raw, output, request, {...receipt,generation_id:'other'}), /RECEIPT_CHANGED/);
  const {batch_index,batch_request_id,...binding} = read('reviewed-grouping-binding.json'), requests = [];
  requests[batch_index] = request;
  assert.deepEqual(recoveredGeneration(directory,{binding,requests}).output,output);
});
test('Ambrx11 exact correction validates before saving and refuses semantic or detail changes', t => {
  const directory = path.join(root, '.extract-runs/jnj-ambrx-reading-sol-20261101-batch-11');
  if (!fs.existsSync(path.join(directory, 'generation.decoded.json'))) return t.skip('Private generation unavailable');
  const request = JSON.parse(fs.readFileSync(path.join(directory, 'request.json')));
  const raw = JSON.parse(fs.readFileSync(path.join(directory, 'generation.decoded.json'))).output;
  const output = structuredClone(raw), event = output.proposed_claims.find(row => row.event_id === 'occurrence:4ff671b3ddf37ea96e61dea580753838c031ca0dffc765076f648c5ee50df83b');
  event.summary[0].text = 'Shah first called O’Connor with the offer.';
  verifyApprovedSummaryRecovery(raw, output, request);
  require('../lib/server/combined-reading-generation').validateCombinedReadingGeneration(output, request);
  const changed = structuredClone(output);
  changed.proposed_claims.find(row => row.event_id === event.event_id).summary[0].text = 'Shah first called O’Connor to withdraw the offer.';
  assert.throws(() => verifyApprovedSummaryRecovery(raw, changed, request), /UNAPPROVED_TEXT/);
  const details = structuredClone(output); details.proposed_claims[0].title.text += ' changed';
  assert.throws(() => verifyApprovedSummaryRecovery(raw, details, request), /UNAPPROVED_TEXT/);
});
test('summary writer refuses a same-length semantic substitution without changing saved output', t => {
  const source = path.join(root, '.extract-runs', cases[1]);
  if (!fs.existsSync(path.join(source,'generation.summary-limit-recovery.json'))) return t.skip('Private recovery unavailable');
  const directory = fs.mkdtempSync(path.join(root, '.extract-runs/exact-summary-writer-test-'));
  try {
    fs.cpSync(source,directory,{recursive:true});
    const receipt = JSON.parse(fs.readFileSync(path.join(directory,'generation.summary-limit-recovery.json')));
    const before = fs.readFileSync(path.join(directory,'generation.successor.json'));
    assert.throws(() => require('../scripts/experiments/recover-reading-summary-limit.cjs').recover({
      directory,event_id:receipt.event_id,summary_index:receipt.summary_index,old_text:receipt.before.text,
      new_text:receipt.after.text.replace(/^Company/,'Parent'),rationale:'Adversarial test, not approved.'}), /UNAPPROVED_TEXT/);
    assert.deepEqual(fs.readFileSync(path.join(directory,'generation.successor.json')),before);
  } finally { fs.rmSync(directory,{recursive:true,force:true}); }
});
