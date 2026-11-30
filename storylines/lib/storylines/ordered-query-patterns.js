'use strict';

const PATTERNS = Object.freeze([
  Object.freeze({
    key: 'exclusivity-resisted-then-granted', version: 3,
    label: 'Exclusivity resisted, then granted',
    elapsedLabel: 'days from first resistance to agreement',
    description: 'A refusal or resistance to exclusivity, followed by source-supported later agreement to exclusivity with the same named bidder.',
    stages: [
      { key: 'resisted', eventType: 'exclusivity_resisted', label: 'Exclusivity rejected or resisted', signal: 'exclusivity_resistance' },
      { key: 'granted', eventType: 'exclusivity_granted', label: 'Exclusivity accepted or granted', signal: 'exclusivity_agreement' }
    ],
    limitation: 'Checks saved facts and their source quotations. Requests, draft exchanges and conditional authority alone do not count as agreement. Same-day order requires explicit times or a source phrase linking the two events. Paragraph order alone is not evidence. A sequence does not establish why the position changed.'
  }),
  Object.freeze({
    key: 'bid-rejected-then-raised', version: 2, collector: 'bid_values', pairing: 'adjacent',
    label: 'Bid rejected, then raised', elapsedLabel: 'days from rejection to higher bid',
    description: 'A rejected or inadequate bid followed by a higher stated price or a source-described increase from the same named bidder.',
    stages: [{ key: 'rejected', eventType: 'bid_rejected', label: 'Bid rejected or inadequate' },
      { key: 'raised', eventType: 'bid_raised', label: 'Higher bid' }],
    limitation: 'Uses the latest source-ordered rejection before the later bid. Requires either two comparable stated per-share prices or a later bid expressly described in the source as an increase. Undisclosed prices stay undisclosed. No arithmetic comparison is made across cash, contingent or stock values. A later increase need not be the next bid after rejection and does not establish why the bidder changed its price.'
  }),
  Object.freeze({
    key: 'draft-termination-fee-changed', version: 2, collector: 'fee_values', pairing: 'adjacent',
    label: 'Termination fee changed in a later draft', elapsedLabel: 'days between draft positions',
    description: 'A termination-fee amount or formula changed in a later merger-agreement draft, for the same payer and fee type.',
    stages: [{ key: 'prior', eventType: 'termination_fee_earlier', label: 'Earlier draft termination fee' },
      { key: 'changed', eventType: 'termination_fee_changed', label: 'Later changed termination fee' }],
    limitation: 'Compares source-backed draft positions for the same named payer and fee type. A changed formula is not necessarily a higher or lower economic amount. Undisclosed amounts stay undisclosed. Open amounts and drafts with unknown order can prevent a comparison. Draft terms are not signed terms.'
  })
]);

function getOrderedPattern(key) { return PATTERNS.find(pattern => pattern.key === key) || null; }
function getPatternForEvents(events) {
  if (!Array.isArray(events)) return null;
  return PATTERNS.find(pattern => pattern.stages.length === events.length
    && pattern.stages.every((stage, index) => stage.eventType === events[index])) || null;
}
module.exports = { PATTERNS, getOrderedPattern, getPatternForEvents };
