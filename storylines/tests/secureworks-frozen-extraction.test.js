'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {createHash}=require('node:crypto');
const cases=require('./fixtures/secureworks-background-extraction-cases.json');
const folder='.extract-runs/secureworks-product-chart-20261018/';
const present=fs.existsSync(folder+'reading.json');
const read=name=>JSON.parse(fs.readFileSync(folder+name));
const rows=event=>Object.values(event.detail).flat();
const text=event=>rows(event).map(row=>row.text).join('\n');
test('saved SecureWorks output satisfies the five pre-extraction source checks',{skip:!present},async t=>{
  const reading=read('reading.json'),basis=read('basis.json'),events=reading.draft.events;
  const bundle=JSON.parse(fs.readFileSync('.extract-runs/combined-product-secureworks-20261017/local-source-bundle.json'));
  const fingerprint=createHash('sha256').update(JSON.stringify(bundle.source_units.map((u,i)=>({source_index:i,source_unit_id:u.source_unit_id,text_sha256:u.text_sha256})))).digest('hex');
  assert.equal(fingerprint,cases.ordered_source_sha256);
  assert.equal(bundle.bundle_id,cases.source_bundle_id);
  const record=prefix=>basis.fact_account.records.find(row=>row.record_ref.record_id.startsWith('candidate:'+prefix)).record;
  const units=new Map(bundle.source_units.map((unit,index)=>[unit.source_unit_id,{...unit,index}]));
  const spans=new Map(basis.fact_account.evidence_catalog.map(span=>[span.evidence_span_id,span]));
  for(const unit of units.values())assert.equal(createHash('sha256').update(unit.text).digest('hex'),unit.text_sha256);
  for(const row of basis.fact_account.records)for(const id of row.selected_evidence_span_ids){
    const span=spans.get(id);assert(span);const unit=units.get(span.source_unit_id);assert(unit);
    assert(span.start_byte>=cases.background_range.start_byte&&span.end_byte<=cases.background_range.end_byte);
    assert(span.start_byte>=unit.start_byte&&span.end_byte<=unit.end_byte);
    assert.equal(Buffer.from(unit.text).subarray(span.start_byte-unit.start_byte,span.end_byte-unit.start_byte).toString('utf8'),span.quotation);
    assert(![87,88].includes(unit.index));
  }
  assert.deepEqual(cases.cases.map(c=>c.id),['fees','engagement','morgan-opinion','piper-opinion','split-board']);
  const board=day=>events.find(e=>e.date.start===day&&e.card.kind==='board');
  await t.test('fees remain outside the Background and Dell payments remain transitional',()=>{
    assert.equal(basis.fact_account.records.filter(r=>r.record_ref.concept_id==='adviser.fee').length,0);
    assert.doesNotMatch(JSON.stringify(basis.fact_account.records.map(r=>r.record.value)),/\$(?:7,500,000|6,500,000|1,000,000|(?:7\.5|6\.5|1)(?:\s*million|m\b))/i);
    const dell=record('21c198c2').value;assert.equal(dell.position_owner,'Dell');
    assert.deepEqual(dell.conditions,['If requested by the counterparty']);
    assert.match(dell.disclosed_position,/fees equal to those under similar existing/);
    assert.match(dell.disclosed_position,/willingness, not entry/);
    assert.match(record('aff9e15f').value.subject,/service fees would equal existing fees/);
    assert.doesNotMatch(JSON.stringify(events),/\$(?:7\.5|6\.5|1)(?:\s*million|m\b)/i);
    assert.match(text(board('2024-10-19')),/paid to Dell under the Transitional Agreements immaterial/);
    const scope=basis.fact_account.source_binding.background_range;
    assert.equal(scope.start_byte,cases.background_range.start_byte);
    assert.equal(scope.end_byte,cases.background_range.end_byte);
  });
  await t.test('approval, execution and earlier work remain distinct',()=>{
    assert.equal(record('23178322').value.decision_date,'2024-10-19');
    for(const prefix of ['93b4952e','c7d0c67e'])assert.equal(record(prefix).value.signing_date,'2024-10-20');
    assert.match(text(board('2024-10-19')),/without Morgan Stanley or Piper Sandler representatives present.*approved entering into letters/);
    for(const firm of ['Morgan Stanley','Piper Sandler']){
      const signed=events.find(e=>e.card.title===firm+' letter signed');
      assert.equal(signed.date.start,'2024-10-20');
      assert.match(text(signed),/executed on October 20, 2024, the day after Board approval/);
    }
    assert(events.some(e=>e.reading_limitations.some(s=>/not a formal engagement or engagement-letter signing/.test(s))));
  });
  const final=board('2024-10-20');
  for(const [prefix,firm] of [['101c96b1','Morgan Stanley'],['8367aa8c','Piper Sandler']]){
    const value=record(prefix).value;assert.equal(value.adviser,firm);
    assert.equal(value.delivery_state,'EXPRESSLY_DELIVERED');assert.equal(value.opinion_form,'ORAL_CONFIRMED_IN_WRITING');
    assert.equal(value.opinion_date,'2024-10-20');assert.equal(value.written_opinion_date,null);
  }
  assert.notEqual(record('101c96b1').value.advice_reference.candidate_id,record('8367aa8c').value.advice_reference.candidate_id);
  await t.test('Morgan Stanley opinion keeps its own scope and exclusions',()=>{
    const opinion=rows(final).find(r=>r.text.startsWith('At the Board’s request, Morgan Stanley'));
    assert.deepEqual(opinion.source_units,[112]);
    for(const pattern of [/oral opinion, later confirmed in writing/,/October 20, 2024/,/\$8\.50 cash per share/,/Company Common Stock holders/,/assumptions.*qualifications.*scope limitations/,/appraisal holders/,/Dell or affiliates/,/Annex C/])assert.match(opinion.text,pattern);
    assert.doesNotMatch(opinion.text,/Class A holders|Annex D/);
  });
  await t.test('Piper Sandler opinion keeps separate Class A scope and exclusions',()=>{
    const opinion=rows(final).find(r=>r.text.startsWith('At the Board’s request, Piper Sandler'));
    assert.deepEqual(opinion.source_units,[113]);
    for(const pattern of [/oral opinion, later confirmed by written delivery/,/October 20, 2024/,/Class A holders/,/assumptions and limitations/,/Dissenting Shares/,/Michael S\. Dell, Dell, the Majority Stockholder/,/Annex D/])assert.match(opinion.text,pattern);
    assert.doesNotMatch(opinion.text,/Annex C/);
  });
  await t.test('split October 15 meeting preserves both bidder directions without page-marker events',()=>{
    const meeting=board('2024-10-15');assert.deepEqual(meeting.source_units,[85,86,89]);
    const grouped=basis.event_account.events.find(event=>event.event_id===meeting.id);
    assert(grouped.members.some(member=>member.record_ref.record_id===record('cbca0afb').record_id));
    assert.match(text(meeting),/encourage a higher Thoma Bravo\/Sophos purchase price and continue supporting Party A's efforts to obtain transaction financing/);
    assert.match(text(meeting),/Continue competition to maximise prices/);
    assert.equal(events.filter(e=>e.source_units.length&&e.source_units.every(i=>[87,88].includes(i))).length,0);
  });
});
