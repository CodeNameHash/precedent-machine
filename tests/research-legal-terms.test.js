const test = require('node:test');
const assert = require('node:assert/strict');
const { legalRows, legalSynopsis } = require('../lib/research/legal-terms');

test('legal views retain recorded negatives and separate MAE from antitrust', () => {
  const rows = [
    {label:'Second Request', value:'No', category:'Antitrust and MAE terms'},
    {label:'Clinical-hold exception to carve-out', value:'No', category:'Antitrust and MAE terms'},
    {label:'Agreement wording · Joint closing conditions', value:'Both votes are required.', category:'Independent research'},
    {label:'Reverse fee ($M)', value:'0', category:'Economics'},
  ];
  assert.deepEqual(legalRows('regulatory', rows), [rows[0]]);
  assert.deepEqual(legalRows('closing', rows), rows.slice(1,3));
  assert.deepEqual(legalRows('agreement', rows), [rows[2]]);
  assert.deepEqual(legalRows('protections', rows), [rows[3]]);
  assert.deepEqual(legalRows('legal-summary', rows), rows);
  assert.equal(legalSynopsis('regulatory', rows), 'Second Request · No');
  assert.equal(legalSynopsis('agreement', []), 'No recorded terms');
});

test('prior analysis matches the original legal parties and announcement, and publication stays distinct from selections', () => {
  const { originalPrecedent, originalPrecedentRows } = require('../lib/research/original-precedent');
  const pfizer = {id:'d42',target:'Metsera, Inc.',buyer:'Pfizer Inc.',announced:'2025-09-22'};
  assert.equal(originalPrecedent({...pfizer, buyer:'Novo Nordisk A/S'}), null);
  assert.equal(originalPrecedent({...pfizer, announced:'2025-11-07'}), null);
  assert.equal(originalPrecedent({...pfizer, id:'d35'}), null);
  const prior = originalPrecedentRows(pfizer);
  assert.equal(prior.filter(row=>!row.id.startsWith('legacy-v1-')).length,originalPrecedent(pfizer).count);
  assert.ok(originalPrecedent(pfizer).legacyCount > 0);
  assert.equal(originalPrecedent(pfizer).coverage, 'selected');
  assert.ok(prior.every(row=>row.evidence[0].quote && row.evidence[0].url.startsWith('https://www.sec.gov/Archives/')));
  assert.ok(legalRows('closing', prior).some(row=>row.label.includes('adverse effect')));
  assert.ok(legalRows('regulatory', prior).every(row=>!row.label.includes('adverse effect')));
  const apogee = originalPrecedent({id:'d13',target:'Apogee Therapeutics, Inc.',buyer:'AbbVie Inc.',announced:'2026-06-22'});
  assert.equal(apogee.publishedCount,733);
});
