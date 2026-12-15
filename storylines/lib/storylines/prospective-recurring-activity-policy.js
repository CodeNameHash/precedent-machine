'use strict';

const { validateAggregateProcessValue, CONCEPT } = require('./phase2-aggregate-process-profile');

const PROSPECTIVE_RECURRING_ACTIVITY_POLICY = Object.freeze({
  policy_id: 'prospective-recurring-activity',
  version: '1.0.0',
  selected_process_profile: false,
  semantics: 'Summary activity includes recurring bilateral discussions and ongoing diligence by one named party, as well as collective process activity and stage cohorts. A single counterparty does not by itself make recurring or ongoing activity an individual event. A discrete dated contact remains an individual contact, not a recurring summary. Preserve the exact reported activity, named participants, restrictions and period. Unknown counts remain null with UNKNOWN qualifier, even when participants are named. Do not infer a date, a count, an exhaustive roster or a unique-bidder total. A continuation across source passages does not establish a separate activity. Preserve all connected evidence without counting the continuation twice. Source support and classification are separate checks: this policy cannot establish that the activity occurred.'
});

function prepareProspectiveActivitySummary(value) {
  return {
    policy_id: PROSPECTIVE_RECURRING_ACTIVITY_POLICY.policy_id,
    policy_version: PROSPECTIVE_RECURRING_ACTIVITY_POLICY.version,
    value: validateAggregateProcessValue(CONCEPT, value),
    event_date: null,
    individual_events: [],
    total_unique_parties: null,
    separate_activity_established: false,
    source_review_required: true,
    qualification: false
  };
}

module.exports = { PROSPECTIVE_RECURRING_ACTIVITY_POLICY, prepareProspectiveActivitySummary };
