'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const React=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const {createCombinedEventDetailPreparation}=require('../lib/server/combined-event-detail');
const {renderLawyerEventDetails}=require('../components/storylines/LawyerEventDetails');
const {eventSourceIndices}=require('../lib/storylines/lawyer-reading-draft');

test('current Metsera NDA primary panels retain every checked standstill statement',{
  skip:!['reading.json','basis.json'].every(name=>fs.existsSync(path.join(__dirname,
    '../.extract-runs/metsera-board-valuations-20261018',name)))
},()=>{
  const directory=path.join(__dirname,'../.extract-runs/metsera-board-valuations-20261018');
  const preview=JSON.parse(fs.readFileSync(path.join(directory,'reading.json')));
  const factory=createCombinedEventDetailPreparation(JSON.parse(fs.readFileSync(path.join(directory,'basis.json'))));
  const events=preview.draft.events.filter(event=>event.card.kind==='nda');
  assert.equal(events.length,7);
  for(const event of events){
    const preparedDetail=factory.getEventDetail(event.id),sources=[];
    const html=renderToStaticMarkup(renderLawyerEventDetails({event,events:preview.draft.events,preparedDetail,styles:{},
      inlineSource(indices){sources.push(indices);return React.createElement('cite',{'data-source':indices.join(',')});},onJump(){}}));
    const $=require('cheerio').load(html),primary=$('[data-detail-section="prepared-standstill"]');
    assert.equal(preparedDetail.nda.standstill_claims.length,1);
    for(const claim of preparedDetail.nda.standstill_claims){
      assert.equal(primary.find('[id="lawyer-record-'+claim.claim_id+'"] p').text(),claim.text);
      assert.equal($('[id="lawyer-record-'+claim.claim_id+'"]').length,1);
      assert.equal(primary.find('cite').attr('data-source'),claim.references.flatMap(ref=>ref.source_indices).join(','));
    }
  }
});

const revision='e739f051eaedecf9c67d282de5444f5fcefc2bcad79bde8ad52e10ea05341e12';
const base=path.join(__dirname,'../.extract-runs/combined-product-metsera-20260913/lawyer-reading-previews',revision);
const available=fs.existsSync(base+'.json')&&fs.existsSync(base+'.basis.json');
const options={skip:available?false:'Private saved Metsera preview and basis are not present.'};
const sourceFile=path.join(__dirname,'../.extract-runs/extraction-full-background-20260913/inputs.json');
const ids={
  board:'occurrence:801af09b63511473301f4359b94d526197229e338bec51a2822398ccd8b6d010',
  proposal:'occurrence:77b727fb6d80ccdb58fa4c5b76b0a1520cb35970d81dcfbc930ee03aa16cb9f9',
  nda:'occurrence:3352e4a52446b406f70cae5c369476b1c3d7faa8b2dab2de3a52234c808b523f',
  documents:'occurrence:344e613b2c538da746ca2df638db35805d08d9b75e9897c6e47463b1de65bb12',
  prior16:'occurrence:20f096b3a0440168c3d9fe842769b9828dad50ac610fb4f9e61f68cef4b0d364',
  prior11:'occurrence:7d3ab9d4d93fdacf182ac8e8bbb4af0774fac63e674bb49e4c57d3c2a123652e',
  board16:'occurrence:111750c8fb7912320398d94a132d3109e45b40c5d484f8380b237bfce96991f1'
};
let saved;
function fixture(){
  if(!saved){
    const preview=JSON.parse(fs.readFileSync(base+'.json','utf8'));
    const basis=JSON.parse(fs.readFileSync(base+'.basis.json','utf8'));
    const factory=createCombinedEventDetailPreparation(basis);
    assert.equal(preview.revision,revision);
    assert.equal(factory.reading_revision,revision);
    saved={preview,basis,factory};
  }
  return saved;
}
function render(name){
  const {preview,factory}=fixture(),event=preview.draft.events.find(row=>row.id===(ids[name]||name));
  assert(event,name+' event must exist in the pinned preview');
  const preparedDetail=factory.getEventDetail(event.id),sources=[],buttons=[],jumps=[];
  const tree=renderLawyerEventDetails({event,events:preview.draft.events,preparedDetail,
    styles:new Proxy({},{get:(_value,key)=>key}),detailStyles:{},onJump:id=>jumps.push(id),
    inlineSource(indices,label){sources.push(indices);return React.createElement('cite',{'data-source':indices.join(','),'data-label':label});},
    createElement(type,props,...children){
      if(type==='button'&&props?.onClick)buttons.push(props.onClick);
      return React.createElement(type,props,...children);
    }});
  const html=renderToStaticMarkup(tree);
  const text=html.replace(/<[^>]*>/g,' ').replace(/&#x27;|&#39;|&apos;/g,"'").replace(/&amp;/g,'&').replace(/\s+/g,' ');
  return {event,preparedDetail,html,text,sources,jumps,buttons,tree};
}
function hasAll(text,patterns){for(const pattern of patterns)assert.match(text,pattern);}
function nodes(tree,predicate){
  if(Array.isArray(tree))return tree.flatMap(child=>nodes(child,predicate));
  if(!tree||typeof tree!=='object')return [];
  return [...(predicate(tree)?[tree]:[]),...nodes(tree.props?.children,predicate)];
}
function omittedClaimProof(event,claim,tree){
  for(const field of ['title','standstill']){
    if(event.card[field]===claim.text&&JSON.stringify(event.card_sources[field])===JSON.stringify(claim.source_units))return field;
  }
  const cardRows=[...(event.card.terms||[]),...(event.card.points||[]),...(event.card.determinations||[])];
  if(cardRows.some(row=>row.text===claim.text&&(row.record_ids||[]).includes(claim.id)
    &&JSON.stringify(row.source_units)===JSON.stringify(claim.source_units)))return 'card row';
  const fuller=Object.values(event.detail).flat().find(row=>row.id!==claim.id&&row.text.includes(claim.text)
    &&nodes(tree,node=>node.props?.id==='lawyer-record-'+row.id).length===1);
  return fuller?'displayed fuller claim':null;
}
function claimFailures(event,claim,tree){
  const failures=[],anchors=nodes(tree,node=>node.props?.id==='lawyer-record-'+claim.id);
  if(anchors.length===0){
    if(!omittedClaimProof(event,claim,tree))failures.push({event:event.id,claim:claim.id,unproved_omission:true});
  }else{
    if(anchors.length!==1)failures.push({event:event.id,claim:claim.id,anchor_count:anchors.length});
    const citations=anchors.flatMap(anchor=>nodes(anchor,node=>node.type==='cite')).map(node=>node.props['data-source']);
    if(!citations.includes(claim.source_units.join(',')))failures.push({event:event.id,claim:claim.id,expected_sources:claim.source_units,actual:citations});
  }
  const sourceTab=new Set(eventSourceIndices(event));
  if(claim.source_units.some(index=>!sourceTab.has(index)))failures.push({event:event.id,claim:claim.id,missing_source_tab_citation:true});
  return failures;
}

test('omission proof rejects a shared record, shortened qualification or unrendered fuller claim',()=>{
  const claim={id:'claim',text:'Payment is due only if the milestone is met.',source_units:[1]};
  const event={card:{title:'Milestone',terms:[{text:'Payment is due.',record_ids:['claim'],source_units:[1]}]},
    card_sources:{title:[1]},detail:{terms:[claim,{id:'fuller',text:claim.text+' The deadline applies.',source_units:[1]}]}};
  assert.equal(omittedClaimProof(event,claim,null),null);
  event.card.terms[0].text=claim.text;
  assert.equal(omittedClaimProof(event,claim,null),'card row');
  event.card.terms[0].source_units=[2];
  assert.equal(omittedClaimProof(event,claim,null),null);
  assert.equal(omittedClaimProof(event,claim,React.createElement('p',{id:'lawyer-record-fuller'})),'displayed fuller claim');
});

test('Metsera January 23 Board retains both insufficiency grounds, regulatory risks and conditional IPO direction',options,()=>{
  const {text,preparedDetail}=render('board');
  hasAll(text,[/Metsera management/i,/value and closing certainty/i,/unless[^.]*materially improved/i,
    /proceed with (?:its |the )?(?:IPO|initial public offering)/i,/early February/i,/approximately \$1\.8 billion/i,
    /regulatory.clearance timing|clearance timing/i,/clearance (?:would|might|may) not be obtained/i]);
  assert.equal(preparedDetail.event.date.start,'2025-01-23');
  assert.equal(preparedDetail.board.decisions.length,1);
  assert.deepEqual(preparedDetail.related_events,[]);
  assert.doesNotMatch(text,/\$1\.8 billion (?:offer|proposal|acquisition price)/i);
});

test('Metsera August 17 proposal retains stock, non-binding status, all five contingent milestones and legal conditions',options,()=>{
  const {text,preparedDetail,event}=render('proposal');
  hasAll(text,[/Party 2/,/non.binding/i,/\$47\.50 (?:in )?Party 2 stock/i,/non.tradeable CVR/i,
    /up to \$95(?:\.00)?(?: per share|\/share)/i,/no commitment (?:on|as to the) efforts/i,
    /3\.7%/,/fully diluted equity value/i,/upfront consideration (?:paid|to be paid) at closing/i,
    /customary circumstances/i,/expected|expectation/i,/subject to (?:completion of |the completion of )?confirmatory (?:due )?diligence/i,
    /(?:8 September|September 8)(?:, 2025)?(?: at|,)? 9(?::00)?(?: a\.m\.| a\.m\.)? Eastern Time/i,
    /requested|proposed exclusivity/i]);
  const milestones=[
    [/\$2\.50/,/weekly/,/MET-097i/,/December 31, 2026|31 December 2026/],
    [/\$10(?:\.00)?/,/monthly/,/MET-097i/,/March 31, 2027|31 March 2027/],
    [/\$10(?:\.00)?/,/combination product/,/March 31, 2028|31 March 2028/],
    [/\$10(?:\.00)?/,/BLA approval/,/MET-097i/,/March 31, 2030|31 March 2030/],
    [/\$15(?:\.00)?/,/BLA approval/,/MET-097o/,/December 31, 2030|31 December 2030/]
  ];
  for(const patterns of milestones){
    const claims=Object.values(event.detail).flat();
    const claim=claims.find(row=>patterns.every(pattern=>pattern.test(row.text)));
    assert(claim,'Each milestone must retain its own amount, product, trigger and deadline');
    assert.match(text,new RegExp(claim.text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
  }
  assert.equal(preparedDetail.proposal.calculations.filter(row=>row.calculation_kind==='PREMIUM').length,0);
  assert.doesNotMatch(text,/(?:guaranteed|upfront|cash at closing) \$95|\$95(?:\.00)? (?:guaranteed|cash at closing)/i);
  assert.doesNotMatch(text,/53%|205%/);
});

test('Metsera August 17 opens both explicit prior proposals and the correct Board meeting',options,()=>{
  const {preparedDetail,buttons,jumps,text}=render('proposal');
  assert.deepEqual(new Set(preparedDetail.proposal.prior_offers.map(row=>row.event.event_id)),new Set([ids.prior16,ids.prior11]));
  for(const click of buttons)click();
  for(const target of [ids.prior16,ids.prior11,ids.board16])assert(jumps.includes(target),'Missing working event target '+target);
  hasAll(text,[/Board meeting/i,/2025-08-16/,/retained.*(?:terms|consideration)/i,/milestone/i,/shortened exclusivity/i]);
});

test('Metsera January 15 NDA shows explicit absence of standstill without inventing an access date',options,()=>{
  const {text,preparedDetail}=render('nda');
  hasAll(text,[/Metsera/,/Party 1/,/2025-01-15/,/no standstill|without standstill/i,
    /following (?:its|the|each) confidentiality agreement|following.*execution/i,/separate access date is not specified/i]);
  assert.equal(preparedDetail.nda.standstill.length,0);
  assert(preparedDetail.nda.standstill_claims.length>0);
  assert.doesNotMatch(text,/standstill[^.]{0,30}(?:unknown|not stated|not disclosed)/i);
});

test('Metsera September 14–21 Pfizer negotiations preserve initial positions, fee basis and draft interval',options,()=>{
  const {text,preparedDetail}=render('documents');
  assert.equal(preparedDetail.event.date.start,'2025-09-14');
  assert.equal(preparedDetail.event.date.end,'2025-09-21');
  hasAll(text,[/September 14 and 21|September 14, 2025 to September 21, 2025/,
    /several drafts/,/Merger Agreement|Merger,/,/CVR(?: Agreement|,)/,/Voting and Support Agreement/,
    /Wachtell Lipton/,/Pfizer.s legal counsel/i,/initial/i,/no commitment/i,
    /4%/,/total (?:value of )?cash and CVR/i,/customary situations/i,/adverse (?:change|recommendation)/i,
    /(?:no|not include an) exception for regulatory matters/i,/not final agreed terms/i,
    /(?:Individual draft versions and exchange dates are not disclosed|individual.*not disclosed)/i]);
  assert.equal(preparedDetail.negotiation.positions.length,4);
  assert.deepEqual(preparedDetail.documents.signings,[]);
  assert.deepEqual(preparedDetail.related_events,[]);
  assert.doesNotMatch(text,/Document signing|Signing date|(?:draft|version) (?:1|2|3)\b/i);
});

test('Metsera panels preserve non-duplicate detail anchors and exact sources, with independent proof for omitted card wording',options,()=>{
  const {preview}=fixture(),allowed=new Set(preview.sourceUnits.map(row=>row.index));
  for(const name of ['board','proposal','nda','documents']){
    const {event,preparedDetail,sources,tree}=render(name);
    for(const claim of Object.values(event.detail).flat()){
      assert.deepEqual(claimFailures(event,claim,tree),[],name+' changed claim or source access '+claim.id);
    }
    assert.equal(preparedDetail.binding.reading_revision,revision);
    assert(sources.length>0);
    for(const indices of sources){assert(indices.length>0,name+' emitted an empty source reference');for(const index of indices)assert(allowed.has(index));}
    assert(sources.some(indices=>indices.includes({board:4,proposal:35,nda:1,documents:69}[name])));
  }
});

test('Metsera panels do not expose internal amount instructions or deny source-stated negotiating status',options,()=>{
  for(const name of ['board','proposal','nda','documents']){
    const {text}=render(name);
    assert.doesNotMatch(text,/Do not show naked amounts/i,name);
    assert.doesNotMatch(text,/status is not separately stated|status not separately stated/i,name);
  }
});

test('all 117 Metsera panels retain each non-duplicate claim once, prove omitted card copies, and preserve all sources and targets',{
  skip:available&&fs.existsSync(sourceFile)?false:'Private saved Metsera preview, basis and original source are required.'
},t=>{
  const {preview,basis}=fixture(),failures=[],originalState=JSON.stringify({preview,basis});
  const sourceMap=new Map(preview.sourceUnits.map(row=>[row.index,row]));
  const originalSources=JSON.parse(fs.readFileSync(sourceFile,'utf8')).source_units;
  const eventIds=new Set(preview.draft.events.map(row=>row.id));
  let claimCount=0,relatedCount=0,sourceListCount=0,retainedCount=0;
  const omittedProofs={};
  assert.equal(eventIds.size,117);
  for(const unit of basis.source_index.source_units){
    const original=originalSources.find(row=>row.source_unit_id===unit.source_unit_id);
    assert(original,'Missing original source '+unit.source_unit_id);
    assert.equal(sourceMap.get(unit.index)?.text,original.text,'Saved source text differs at index '+unit.index);
  }
  for(const event of preview.draft.events){
    const {tree,sources,buttons,jumps,preparedDetail}=render(event.id);
    const claims=Object.values(event.detail).flat();
    for(const claim of claims){
      claimCount++;
      const anchors=nodes(tree,node=>node.props?.id==='lawyer-record-'+claim.id);
      if(anchors.length===1)retainedCount++;
      if(anchors.length===0){
        const proof=omittedClaimProof(event,claim,tree);
        omittedProofs[proof]=(omittedProofs[proof]||0)+1;
      }
      failures.push(...claimFailures(event,claim,tree));
    }
    for(const indices of sources){
      sourceListCount++;
      if(!indices.length||indices.some(index=>!Number.isInteger(index)||!sourceMap.has(index)))failures.push({event:event.id,invalid_source_list:indices});
    }
    for(const click of buttons)click();
    const expectedTargets=new Set([...event.related.map(row=>row.event_id),
      ...preparedDetail.related_events.map(row=>row.event.event_id),
      ...(preparedDetail.proposal?.prior_offers||[]).map(row=>row.event.event_id)]);
    relatedCount+=expectedTargets.size;
    for(const target of expectedTargets){
      if(!eventIds.has(target)||!jumps.includes(target))failures.push({event:event.id,missing_click_target:target});
    }
    for(const target of jumps)if(!eventIds.has(target))failures.push({event:event.id,invalid_click_target:target});
  }
  assert.deepEqual(omittedProofs,{title:117});
  assert.equal(retainedCount,claimCount-117);
  assert.equal(JSON.stringify({preview,basis}),originalState,'Rendering must not change the saved event, claim, source or comment revision identity');
  t.diagnostic(JSON.stringify({events:eventIds.size,claims:claimCount,retained:retainedCount,omitted_proofs:omittedProofs,source_lists:sourceListCount,related_targets:relatedCount,failures:failures.length}));
  assert.deepEqual(failures,[]);
});
