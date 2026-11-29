'use strict';

const test=require('node:test'),assert=require('node:assert/strict');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const {inphiEventCardCopy,inphiDraftCardCopy}=require('../lib/server/inphi-card-copy');
const {informativePoints}=require('../lib/storylines/event-card-copy');
const {LawyerEventBody}=require('../components/storylines/LawyerEventBody');
const {BackgroundTimelineItem}=require('../components/storylines/LawyerBackgroundView');
const review=require('../server-data/inphi-card-copy-review.json');
const saved=require('../server-data/inphi-compiled-reader-20261031/reading.json');
const styles=new Proxy({},{get:(_target,key)=>key});

test('the display-copy review covers every generic Inphi event without changing saved facts',()=>{
  const before=JSON.stringify(saved.preview.draft);
  const result=inphiDraftCardCopy(saved.preview.draft);
  const originalEvents=saved.preview.draft.events.filter(event=>event.card.kind==='event');
  assert.equal(review.length,80);
  assert.deepEqual(review.map(row=>row.event_id),originalEvents.map(event=>event.id));
  for(const original of saved.preview.draft.events){
    const shown=result.events.find(event=>event.id===original.id);
    if(original.card.kind!=='event'){assert.strictEqual(shown,original);continue;}
    const expected=review.find(row=>row.event_id===original.id);
    assert.deepEqual(shown.card.display_points.map(point=>point.text),expected.display_text);
    assert.deepEqual(shown.card.points,original.card.points);
    assert.deepEqual(shown.detail,original.detail);
    assert.deepEqual(informativePoints(shown.card),shown.card.display_points);
    assert.deepEqual(inphiEventCardCopy(shown),shown);
  }
  assert.equal(JSON.stringify(saved.preview.draft),before);
  assert(Object.isFrozen(result.events));
});

test('all reviewed entries reject changed event identity, title, source text and source links',()=>{
  for(const expected of review){
    const original=saved.preview.draft.events.find(event=>event.id===expected.event_id);
    const mutations=[
      event=>{event.id='occurrence:'+'a'.repeat(64);},
      event=>{event.card.title+=' changed';},
      event=>{event.card.kind='proposal';},
      event=>{event.date.label='Changed date';},
      event=>{event.source_units=[999];},
      event=>{event.card_sources.title=[999];},
      ...(original.card.points.length?[
        event=>{event.card.points[0].text+=' Changed.';},
        event=>{event.card.points[0].record_ids=['changed-record'];},
        event=>{event.card.points[0].source_units=[999];},
        event=>{event.card.points=[];}
      ]:[])
    ];
    for(const mutate of mutations){
      const changed=structuredClone(original);mutate(changed);
      assert.throws(()=>inphiEventCardCopy(changed),/INPHI_CARD_COPY_EVIDENCE_CHANGED/,expected.title);
    }
  }
  const missing=structuredClone(saved.preview.draft);missing.events.splice(0,1);
  assert.throws(()=>inphiDraftCardCopy(missing),/INPHI_CARD_COPY_EVIDENCE_CHANGED/);
});

test('initial and hydrated Inphi cards keep identical concise copy and retain full source detail',async()=>{
  process.env.VERCEL_ENV='preview';
  const {reading,selection}=require('../lib/server/inphi-reviewed-connected-private-runtime').inphiReviewedConnectedPrivateRuntimes();
  const page=await reading.readPage(selection),common={revision:page.preview.revision,preview_id:page.preview.previewId};
  const generic=page.preview.draft.events.filter(event=>event.card.kind==='event');
  for(let index=0;index<generic.length;index+=4){
    const events=generic.slice(index,index+4);
    const loaded=await reading.demand(selection,{...common,mode:'events',event_id:events.map(event=>event.id)});
    for(const initial of events){
      const hydrated=loaded.events.find(event=>event.id===initial.id);
      assert.deepEqual(hydrated.card.display_points,initial.card.display_points,initial.card.title);
      const render=event=>renderToStaticMarkup(React.createElement(LawyerEventBody,{card:event.card,styles}));
      assert.equal(render(initial),render(hydrated),initial.card.title);
      const background=event=>renderToStaticMarkup(React.createElement(BackgroundTimelineItem,{row:{type:'event',event},styles,onOpen(){}}));
      assert.equal(background(initial),background(hydrated),initial.card.title);
      const original=saved.preview.draft.events.find(event=>event.id===initial.id);
      assert.deepEqual(hydrated.card.points,original.card.points);
      assert.deepEqual(hydrated.detail,original.detail);
    }
  }
  const find=pattern=>generic.find(event=>pattern.test(event.card.title)).card.display_points.map(point=>point.text).join(' ');
  assert.equal(find(/Party A makes an unsolicited/),'No price or other terms were included.');
  assert.equal(find(/Party A discussions end/),'');
  assert.equal(find(/Murphy again raises/),'No price or other specific terms were discussed.');
  assert.equal(find(/Tamer notifies Qatalyst/),'Following the September 17 call.');
  assert.match(find(/Inphi states conditions/),/standstill and employee non-solicitation/);
  assert.match(find(/Tamer and Murphy negotiate a conditional/),/\$66 cash and \$97 stock.*Subject to reciprocal diligence/);
  assert.match(find(/Marvell and Inphi enter exclusivity/),/through November 3, 2020/);
});
