'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { projectReadingRecord }
  = require('../lib/storylines/ordinary-reading-presentation');

const paulWeissSource = 'On August 12, 2025, the Board held a meeting at which members of '
  + 'Metsera management and representatives of Paul, Weiss, Rifkind, Wharton & Garrison LLP '
  + '(“Paul, Weiss”), legal counsel to the Company, were present.';
const adviserScopeSource = 'Goldman Sachs & Co LLC (“Goldman Sachs”) and Guggenheim Securities, '
  + 'LLC (“Guggenheim Securities”) both acted as underwriters in Metsera’s initial public offering '
  + 'and thereafter acted as financial advisors to Metsera and provided advice and analyses to '
  + 'Metsera in respect of the various proposals received and engaged in discussions with potential '
  + 'counterparties.';

test('comment 33 presents definition-only counsel text as a disclosed role, not an engagement', () => {
  assert.doesNotMatch(paulWeissSource, /\bengag(?:e|ed|ement)\b/i);
  assert.match(paulWeissSource, /legal counsel to the Company/);
  const record = { concept_id: 'adviser.engagement', value: {
    adviser: 'Paul, Weiss, Rifkind, Wharton & Garrison LLP', client: 'Metsera', conditions: [],
    disclosed_role: 'legal counsel to the Company', engagement_date: null,
    related_event_reference: { kind: 'SOURCE_ANCHOR', concept_id: 'meeting.occurrence',
      document_id: '6dd38b82f0d0c5e0b8fad582bff5fda50be4733aaa390fa8e736dcecb856086c',
      source_unit_id: 'source-unit:e5872fd9cf5dca1128912eba17b769229c8856adc3c2d47873885c439c34cef8',
      evidence_span_id: 'evidence-span:7a37af710e80065e2420b366884897fa8852ff2828d8dbd4e6328ffc5245a337' }
  } };
  const result = projectReadingRecord(record);
  assert.equal(result.heading, 'Disclosed adviser role');
  assert.equal(result.lead,
    'Paul, Weiss, Rifkind, Wharton & Garrison LLP was identified as legal counsel to the Company.');
  assert.equal(result.relative_time, null);
  assert.deepEqual(result.compact.sections[0], { kind: 'SUMMARY', tokens: [
    { kind: 'PARTY', text: 'Paul, Weiss, Rifkind, Wharton & Garrison LLP', role: 'ADVISER' },
    { kind: 'TEXT', text: 'identified as' },
    { kind: 'DETAIL', text: 'legal counsel to the Company' }
  ] });
  assert.ok(result.bullets.includes(
    'No engagement date is recorded.'
  ));
  assert.doesNotMatch(`${result.heading} ${result.lead}`, /\bengag/i);
});

test('comment 36 presents continuing adviser boilerplate as scope, not a dated advice event', () => {
  assert.match(adviserScopeSource, /thereafter acted as financial advisors/);
  assert.doesNotMatch(adviserScopeSource, /\b(?:on|dated)\s+[A-Z][a-z]+\s+\d{1,2}/);
  const record = { concept_id: 'adviser.advice', value: {
    advice_date: null, adviser: 'Goldman Sachs', disclosed_substance: null,
    meeting_reference: null, recipient: 'Metsera',
    relative_time: 'After Metsera’s initial public offering',
    subject: 'Advice and analyses in respect of the various proposals received',
    substance_disclosure: 'ADVICE_REPORTED_ONLY'
  } };
  const result = projectReadingRecord(record);
  assert.equal(result.heading, 'Disclosed adviser scope');
  assert.equal(result.compact.disclosure_kind, 'ADVISER_SCOPE');
  assert.equal(result.lead,
    'Goldman Sachs had a disclosed scope covering advice and analyses in respect of the various proposals received.');
  assert.equal(result.relative_time, 'After Metsera’s initial public offering');
  assert.ok(result.bullets.includes(
    'No separate advice date is recorded.'));
  assert.doesNotMatch(JSON.stringify(result), /Advice was reported from Goldman Sachs/);
  assert.deepEqual(result.compact.sections[0], { kind: 'SUMMARY', tokens: [
    { kind: 'PARTY', text: 'Goldman Sachs', role: 'ADVISER' },
    { kind: 'TEXT', text: 'had a disclosed scope covering' },
    { kind: 'DETAIL', text: 'advice and analyses in respect of the various proposals received' }
  ] });
});
