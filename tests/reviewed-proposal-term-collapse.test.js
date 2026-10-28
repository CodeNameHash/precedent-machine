'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {reviewedProposalTermCollapse:prepare}=require('../lib/storylines/reviewed-proposal-term-collapse');
const review=require('../server-data/metsera-aug11-proposal-term-collapse-review.json');
function fixture(){return JSON.parse(JSON.stringify({review,event:{id:review.event_id,card:review.card,
  detail:{terms:review.claims.map(c=>({id:c.claim_id,text:c.text}))}},detail:{schema:'combined-event-detail/1',
  detail_id:review.detail_id,event:{event_id:review.event_id,kind:'PROPOSAL'},binding:{reading_revision:review.reading_revision},
  display_claims:review.claims,fallback:{owned_records:review.records},evidence_bank:review.evidence,
  proposal:{current:{consideration:review.consideration},calculations:[review.calculation]}}}));}
test('only two exact reviewed claims move to full description, originals unchanged',()=>{
  const i=fixture(),before=JSON.stringify(i),result=prepare(i);assert(result);
  assert.deepEqual(result.collapsed_claims.map(c=>c.claim_id),review.collapsed_claim_ids);
  assert.deepEqual(result.retained_claim_ids,review.retained_claim_ids);assert.equal(JSON.stringify(i),before);
});
test('stale, held, altered, foreign and missing evidence retain all original rows',()=>{
  for(const mutate of [i=>i.detail.binding.reading_revision='old',i=>i.detail.detail_id='old',
    i=>i.event.card.terms[0].text+=' changed',i=>i.detail.display_claims[0].text+=' changed',
    i=>i.event.detail.terms.pop(),i=>i.detail.fallback.owned_records[0].held_fields=['conditions'],
    i=>i.detail.fallback.owned_records[0].status='UNKNOWN',i=>i.detail.fallback.owned_records[0].references[0].owner_event_id='foreign',
    i=>i.detail.evidence_bank[0].quotation+=' changed',i=>i.detail.evidence_bank.pop(),
    i=>i.detail.proposal.current.consideration.value+=' changed',i=>i.detail.proposal.calculations[0].value.result_amount='40',
    i=>i.review.collapsed_claim_ids.push(i.review.retained_claim_ids[0]),i=>i.review.claims=new Array(2)]){
    const i=fixture();mutate(i);assert.equal(prepare(i),null);
  }
});
const file=path.join(__dirname,'../.extract-runs/compiled-private-readers-20261018/metsera-board-valuations.json');
test('actual August11 detail keeps one primary named condition and complete consideration, with both originals accessible',{skip:!fs.existsSync(file)},()=>{
  const c=JSON.parse(fs.readFileSync(file,'utf8')),detail=c.event_details.find(d=>d.event.event_id===review.event_id),
    event=c.preview.draft.events.find(e=>e.id===review.event_id),React=require('react');
  const render=(d,hydrated=true)=>require('react-dom/server').renderToStaticMarkup(require('../components/storylines/LawyerEventDetails').renderLawyerEventDetails({
    event,events:c.preview.draft.events.map(e=>({...e,...(hydrated?{preparedDetail:c.event_details.find(d=>d.event.event_id===e.id)}:{})})),preparedDetail:d,styles:{},detailStyles:{},onJump(){},inlineSource(indices){return React.createElement('cite',{'data-source':indices.join(',')});}}));
  const $=require('cheerio').load(render(detail)),section=$('[data-detail-section="terms-and-conditions"]'),full=section.find('[data-proposal-full-description]');
  assert.equal(full.length,1);assert.equal(full.attr('open'),undefined);
  assert.equal(section.find('tbody tr').length,2);assert.match(section.find('tbody').text(),/ARCH Venture Partners and Validae Health/);
  for(const id of review.collapsed_claim_ids){const row=full.find('[id="lawyer-record-'+id+'"]');assert.equal(row.length,1);
    assert(row.text().includes(review.claims.find(c=>c.claim_id===id).text));assert(row.find('cite').length);}
  const consideration=$('[data-detail-section="proposal-consideration"]');
  for(const text of ['$34','Up to $5','Up to $39'])assert(consideration.text().includes(text),text);
  assert.equal(section.find('[data-reviewed-cvr-condition] td').text(),review.condition_text);
  assert(!consideration.text().includes(review.claims.find(c=>c.claim_id===review.consideration_claim_id).text));
  assert.equal(full.find('[id="lawyer-record-'+review.consideration_claim_id+'"]').length,1);
  const unloaded=require('cheerio').load(render(detail,false));
  assert.equal(unloaded('[data-reviewed-cvr-condition]').length,0);
  assert(unloaded('[data-detail-section="terms-and-conditions"] tbody').text().includes('up to $39.00'));
  assert(unloaded('[data-detail-section="proposal-consideration"]').text().includes('non-tradeable'));
  const changed=structuredClone(detail);changed.detail_id='stale';
  const fallback=require('cheerio').load(render(changed));assert.equal(fallback('[data-proposal-full-description]').length,0);
  assert.equal(fallback('[data-detail-section="terms-and-conditions"] tbody tr').length,3);
});
