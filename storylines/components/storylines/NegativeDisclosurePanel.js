'use strict';

const React = require('react');
const h = React.createElement;
const STATEMENT = 'No exclusivity arrangement is disclosed in the examined Background section.';
const MESSAGES = Object.freeze({
  NOT_RUN: 'The Background section has not been checked for this statement.',
  QUEUED: 'The examination is queued. You can continue using this page.',
  RUNNING: 'The worker is examining the Background section.',
  PAUSED: 'Progress is saved. The worker will continue from the saved position.',
  FAILED: 'The examination did not complete. No absence statement can be published from it.',
  RECOVERY_REQUIRED: 'Saved work needs recovery before this examination can continue.',
  UNAVAILABLE: 'This examination is not available yet. Your existing analysis is unchanged.',
  DISCLOSED: 'The examination found disclosure of an exclusivity arrangement. It cannot support a “not disclosed” statement.',
  AMBIGUOUS: 'The examination found unclear wording. It cannot support a “not disclosed” statement.',
  HUMAN_CONFIRMATION_REQUIRED: 'This is a machine-proposed finding. The existing Publish reviewed version action will include your confirmation.',
  PUBLISHED: 'This finding is included in the reviewed version.'
});

function NegativeDisclosurePanel({ status, examinedPassageCount, sourceLabel, busy = false,
  onStart, onReadSource, styles = {} }) {
  const selected = Object.hasOwn(MESSAGES, status) ? status : 'UNAVAILABLE';
  const proposed = selected === 'HUMAN_CONFIRMATION_REQUIRED';
  const published = selected === 'PUBLISHED';
  const count = Number.isSafeInteger(examinedPassageCount) && examinedPassageCount > 0
    ? examinedPassageCount : null;
  const label = typeof sourceLabel === 'string' && sourceLabel.trim()
    ? sourceLabel.slice(0, 200) : 'The saved filing used for this analysis';
  return h('section', { className: styles.notice, 'aria-label': 'Exclusivity disclosure examination' },
    h('h3', null, 'Exclusivity disclosure'),
    (proposed || published) && h('p', null, STATEMENT),
    h('p', { role: 'status', 'aria-live': 'polite' }, MESSAGES[selected]),
    proposed && h('p', null, 'No separate confirmation step is needed.'),
    ['NOT_RUN', 'FAILED'].includes(selected) && typeof onStart === 'function' && h('button', {
      type: 'button', disabled: busy, onClick: onStart
    }, selected === 'FAILED'
      ? busy ? 'Retrying examination...' : 'Retry examination'
      : busy ? 'Starting examination...' : 'Examine Background section'),
    h('details', null,
      h('summary', null, 'Source and limits'),
      h('dl', null,
        h('dt', null, 'Source'), h('dd', null, label),
        h('dt', null, 'Section'), h('dd', null, 'Background section only'),
        count !== null && h(React.Fragment, null,
          h('dt', null, 'Passages examined'), h('dd', null, count))),
      h('p', null, 'This check concerns disclosure in the identified saved section. It does not establish that no arrangement existed. It does not cover the whole filing or later filings.'),
      typeof onReadSource === 'function' && h('button', {
        type: 'button', disabled: busy, onClick: onReadSource
      }, 'Read examined source')));
}

module.exports = { NegativeDisclosurePanel };
