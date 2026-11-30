'use strict';

const { createHash } = require('node:crypto');
const pins = require('./bms-clause-pins.json');

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function verifiedRange(body, range) {
  return range.start >= 0 && range.end > range.start && range.end <= body.length &&
    digest(body.subarray(range.start,range.end)) === range.sha256;
}

function signedRangeEnd(id, metadata, body, start) {
  const pin = pins[id];
  if (!pin || pin.sha256 !== metadata.canonical_sha256 || pin.url !== metadata.sec_url) return null;
  for (const claim of Object.values(pin.claims)) {
    const range = claim.ranges.find(item => item.start === start);
    if (range && verifiedRange(body,range)) return range.end;
  }
  return null;
}

function supplementBmsEvidence(deal, rows, agreement, body) {
  const pin = pins[deal.id];
  if (!pin || !rows) return [];
  const additions = [];
  for (const row of rows) {
    const claim = pin.claims[row.id];
    if (!claim || claim.label !== row.label) continue;
    if (digest(row.value) !== claim.summarySha256 || pin.sha256 !== agreement?.canonical_sha256 ||
        pin.url !== agreement.sec_url || !body || !claim.ranges.every(range => verifiedRange(body,range))) {
      additions.push({ fact_id:row.id, kind:'independent', label:'Controlling-clause support unavailable',
        note:'The current reading or signed transcript differs from its checked version. The imported excerpt alone does not establish all payment conditions.' });
      continue;
    }
    for (const [index,range] of claim.ranges.entries()) {
      additions.push({fact_id:row.id, kind:'independent', label:range.label, url:pin.url,
        location:range.label + ' · UTF-8 bytes ' + range.start + '–' + range.end,
        quote:body.subarray(range.start,range.end).toString('utf8'), note:index === 0 ? claim.note || '' : ''});
    }
  }
  return additions;
}

module.exports = { supplementBmsEvidence, signedRangeEnd };
