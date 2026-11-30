'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const { createHash } = require('node:crypto');
const pins = require('../lib/research/bms-clause-pins.json');
const { supplementBmsEvidence, signedRangeEnd } = require('../lib/research/bms-clause-evidence');
const { readAgreement } = require('../lib/research/agreement-reader');
const { openCohortDatabase } = require('../lib/research/cohort-database');
const { readSeedDeal } = require('../lib/research/seed-deal');

test('a changed draft cannot borrow the original agreement support', () => {
  const pin = pins.d108;
  const row = {id:15194,label:pin.claims[15194].label,value:'Different consideration'};
  const [gap] = supplementBmsEvidence({id:'d108'},[row],null,null);
  assert.match(gap.label,/unavailable/);
  assert.equal(gap.quote,undefined);
  assert.equal(signedRangeEnd('d108',{},Buffer.alloc(0),0),null);
});

const filename = process.env.BMS_CLAUSE_TEST_DATABASE;
test('all twelve pinned draft readings retain original evidence and resolve each supplement in the signed reader',
  {skip:!filename || !existsSync(filename)},() => {
  const db = openCohortDatabase(filename);
  let claims = 0;
  try {
    for (const [deal,pin] of Object.entries(pins)) {
      const {rows} = readSeedDeal(db,deal);
      for (const [id,claim] of Object.entries(pin.claims)) {
        const row = rows.find(item => item.id === Number(id));
        assert.ok(row.evidence.length > claim.ranges.length);
        for (const [index,range] of claim.ranges.entries()) {
          const item = row.evidence[index];
          assert.equal(item.clauseOffset,range.start);
          assert.equal(createHash('sha256').update(item.quote).digest('hex'),range.sha256);
          const reader = readAgreement(filename,{deal,at:range.start});
          assert.ok(reader.focus.end > reader.focus.start);
          const highlighted = reader.body.slice(reader.focus.start,reader.focus.end);
          assert.ok(item.quote.startsWith(highlighted));
        }
        claims++;
      }
    }
  } finally { db.close(); }
  assert.equal(claims,12);
});
