'use strict';

const { READING_DEMAND_EVENT_BATCH_SIZE, READING_DEMAND_MAX_BYTES, READING_DEMAND_PROCESS_SUMMARY_SCOPE }
  = require('../storylines/lawyer-reading-demand-contract');
const { processViewSummary } = require('./lawyer-process-view-summary');
const { inphiEventCardCopy, inphiDraftCardCopy } = require('./inphi-card-copy');

const LEGAL_ADVISERS=Object.freeze([
  Object.freeze({event_id:'occurrence:5c3abc2da9520175672ab3e6f46e9500086a1c013511cb2704108797230ab523',
    record_id:'combined-event-claim:47334901f6180d481724eb697b871d470e06584be7c8163763f263480749c7f3',
    adviser:'Hogan Lovells',client:'Marvell',timing:'September 17, 2020',
    title:'Marvell discusses potential Hogan Lovells engagement'}),
  Object.freeze({event_id:'occurrence:4f810474c55f71008191c0e635993be948ad21f5970df6b2019b713b2cd19306',
    record_id:'combined-event-claim:8a5d0b8668cce3424b31dbb8cb647d513aa1ff386206ff166dba1c403e28d077',
    adviser:'Pillsbury',client:'Inphi',timing:'October 23, 2020',
    title:"Pillsbury delivers Inphi's revised draft Merger Agreement to Hogan Lovells"})]);

function legalAdviserSelections(draft){return LEGAL_ADVISERS.map(row=>{
  const event=draft.events.find(event=>event.id===row.event_id);
  const linked=event?.card?.title===row.title&&event.card.points?.some(point=>point.record_ids?.includes(row.record_id));
  if(!linked)throw Error('INPHI_LEGAL_ADVISER_EVIDENCE_CHANGED');
  return {adviser:row.adviser,client:row.client,role:'Legal adviser',timing:row.timing,
    record_ids:[row.record_id],relationship_record_ids:[row.record_id],attendance_names:[],attendance_items:[]};
});}

const PARTICIPANTS = [
  { party: 'Party A', events: [
    { id: 'b6e5f6267e96a65aecac9f297ea958ce0123b151c5f73a091b3796562068b0f7',
      title: 'Party A makes an unsolicited transaction inquiry to Tamer',
      claim: 'bf3b15c5e0215f4d9c4d302fbf70570a385acd9ca7384d97d5a178c623f5a1b2', source: 6,
      text: 'In July 2019, Tamer received Party A’s unsolicited inquiry about a potential strategic transaction. It included no price or other terms.' },
    { id: '9153bb4b8624fd5d265d364eab3c69f9e33b3909bc48817d6123782bc44ebfe5',
      title: 'Inphi management and Qatalyst discuss a potential transaction with Party A',
      claim: '8b222102309fd6fb92df5b20d309cfa7577b1f4d562b1e945f06005504bb18ac', source: 6,
      text: 'Between July and November 2019, at the Inphi Board’s direction, Inphi management and Qatalyst representatives discussed a possible strategic transaction with Party A following its inquiry.' },
    { id: 'df8abd2396faa179690a5c8071f108926087e810500cac28fa067de7be40f634',
      title: 'Party A discussions end over regulatory concerns',
      claim: '20101569473eb56c284c2396c0f9c5f57a2007d0fa349dc91df76a6e299ca67f', source: 6,
      text: 'Discussions with Party A were discontinued because of concerns about regulatory aspects of a potential strategic transaction between Inphi and Party A.' },
  ] },
  { party: 'Additional strategic party', events: [
    { id: 'b25aadf952a73e9f8d8a9c218628cadef857af9bf04957e63abb7dc88f754cbd',
      title: 'Inphi Board directs continued Marvell discussions and outreach to another party',
      claim: 'a3875a807e90e72e4eb30c4368fec2bd5dadd58995c9fb54b8f9ccb48fac2f6d', source: 17,
      text: 'It directed Tamer to approach one party not contacted in 2019, which might have strategic interest and resources to complete a transaction.' },
    { id: 'aff368a2c13c82c8d08476ff40d64f07cdd2f1134d193caaa48553e80c632619',
      title: 'Inphi management meets another potential strategic party',
      claim: '122fd294087c8469d19ad14e2d53520a311717b042817a5adfc9d85a1cc71f74', source: 26,
      text: 'Earlier on September 30, 2020, Inphi’s management team met the potential strategic party contacted by Dr. Tamer following the September 21 Board meeting. The source reports that the party had declined to engage in discussions about a potential strategic transaction.' },
  ] },
];

function processParticipantSelections(draft) {
  return PARTICIPANTS.map(participant => ({ party: participant.party,
    event_ids: participant.events.map(expected => {
      const event = draft.events.find(row => row.id === 'occurrence:' + expected.id);
      const claim = Object.values(event?.detail || {}).flat().find(row => row.id === 'combined-event-claim:' + expected.claim);
      if (event?.card?.title !== expected.title || event.card.kind === 'proposal'
        || claim?.text !== expected.text || claim.source_units?.length !== 1
        || claim.source_units[0] !== expected.source || !event.source_units.includes(expected.source)) {
        throw Error('INPHI_PROCESS_PARTICIPANT_EVIDENCE_CHANGED');
      }
      return event.id;
    }) }));
}

const DOCUMENTS = [
  ['a3c8e4b3f00c6df57cf84ced9c83e4e51a4048a16b3e98306becf0330435c95f', 'Hogan Lovells sends initial merger agreement draft to Pillsbury', [48]],
  ['78059b5b56e834418d0994a2c836ed2110c004d760b1640d879747812e74b8e4', 'Pillsbury sends revised merger agreement draft to Hogan Lovells', [51]],
  ['d6c81b734e3c6208d22bd9fea3d8a44135fccb371f6f11cae2f4ef416afa4925', 'Hogan Lovells delivers revised draft Merger Agreement to Pillsbury', [59]],
  ['4f810474c55f71008191c0e635993be948ad21f5970df6b2019b713b2cd19306', "Pillsbury delivers Inphi's revised draft Merger Agreement to Hogan Lovells", [61]],
  ['4e9574ee94009752a2331ecd65ebd71089c555fd3b2fc23a4b8137781206b4f0', 'Hogan Lovells delivers revised merger draft to Pillsbury', [69, 70]],
  ['fbfa54dd9d51b9205ad28eee969dcd3ecd2c1699f1b16f5fc0db3ca91d61cb8b', 'Pillsbury’s revised draft leaves termination fee amounts open', [69, 70]],
  ['5349ea91e4308a0ceae85a216c25f7f0fb590d1b6a6ca9fb7d312faee726b849', 'Pillsbury delivers revised draft proposing different termination fees', [71]],
  ['b58dd172c7a70a71cdbe93d36031baef0870aaa9bb1a605846111c9f95276b2a', 'Inphi engages Qatalyst Partners as financial adviser', [6]],
];

function documentEventIds(draft) {
  return DOCUMENTS.map(([id, title, sources]) => {
    const event = draft.events.find(row => row.id === 'occurrence:' + id);
    if (event?.card?.title !== title || JSON.stringify(event.source_units) !== JSON.stringify(sources)) {
      throw Error('INPHI_DOCUMENT_EVIDENCE_CHANGED');
    }
    return event.id;
  });
}

function chronologicalInphiDraft(draft) {
  const earlyId = 'occurrence:08551b6aeaa0f7a55b1e09bebee4d6d99204f0ce0be1c14657d7359370292bba';
  const laterId = 'occurrence:65eeb4fde618eca92d05a884d060fce21a47c2450973292dfa80608ccf832717';
  const early = draft.events.find(event => event.id === earlyId);
  const later = draft.events.find(event => event.id === laterId);
  if (early?.date?.label !== 'April and May 2020' || early.date.start !== null
    || early.card.title !== 'Marvell prepares updated Inphi transaction analysis'
    || later?.date?.label !== 'June 23, 2020' || later.date.start !== '2020-06-23'
    || later.card.title !== 'Updated Inphi transaction analysis is presented to Marvell management') {
    throw Error('INPHI_CHRONOLOGY_EVIDENCE_CHANGED');
  }
  const events = draft.events.filter(event => event.id !== earlyId);
  events.splice(events.findIndex(event => event.id === laterId), 0, early);
  return { ...draft, events };
}

const NON_PRICE_CONTEXT = [
  ['49e435571651cb7f961ad7841c6039493bdacf80f8fe8a2459af021f63319597', '2020-09-29',
    'Marvell conveys preliminary non-binding proposal to Inphi', 'terms', 'a48b6f6777a98a383b46522f0723af87d2c2404b52b14a588a64282c4ec6f918', [25],
    'Murphy wanted negotiations finalised by November 3, 2020 because the upcoming United States elections could cause stock market uncertainty and volatility. This was a desired negotiation timetable, not a stated exclusivity expiry.'],
  ['6554668edfe3fbb03219523d90e184e870e28f1aee9b122ef9943f6954df384e', '2020-09-20',
    'Marvell and Inphi enter mutual non-disclosure agreement', 'terms', '50d1ebf74b8b733704b883ad5477cbf243bb80a4cea4587422e5e1cfdb8c069e', [16],
    'No standstill or employee non-solicitation provision.'],
  ['94b5586989241ff8f4b3cec24da14b3a0d92f43406a4cddcd9959887cc40cfc9', '2020-10-08',
    'Inphi Board directs counterproposal and conditionally authorises acceptance and exclusivity', 'decisions', 'bd379f7579f3194eb1158858b36c122762b177ab1dce8fcee8de1f755af82788', [38],
    'If the parties pursued a transaction, management was to ensure that any definitive agreement with Marvell would not prevent the Board from considering a superior offer if one were made.'],
  ['cd43ff527a45799a03818fb4056db3fec699259826789c4e4a8bb5170b6b12af', '2020-10-10',
    'Marvell and Inphi execute amended mutual non-disclosure agreement', 'terms', 'cdf2e40d25b1793db93a3cd8b59ee35bd6f6b1bd4831c4dd3c759adf5003b173', [45, 46],
    'Marvell bound by conditional 180-day standstill.'],
  ['cd43ff527a45799a03818fb4056db3fec699259826789c4e4a8bb5170b6b12af', '2020-10-10',
    'Marvell and Inphi execute amended mutual non-disclosure agreement', 'terms', '08da61cb61b24c2d0145151aa423b0d44b0dca7dc61bfcae9d10a540ae5d8906', [45, 46],
    'The agreement included mutual employee non-solicitation. Marvell’s standstill automatically terminates if a third party agrees to purchase, commences a tender offer for, or acquires at least 20% of outstanding Inphi shares or a substantial portion of Inphi’s assets.'],
  ['e447616e68aea5eb9c7de0a3a38cfdbb1c43c150953a23b8b78848a224316e20', '2020-10-19',
    'Hogan Lovells delivers Merger Agreement issues list to Pillsbury', 'discussion', 'b15fe6dc84bc0214e65a14fa6359d04fcd91e21539f4e6a3debccee43fd35d59', [53],
    'The open issues included termination fee amounts and triggers; deal protection provisions for both Marvell and Inphi; required efforts to obtain regulatory approvals; the outside termination date; Inphi’s request to appoint an Inphi director to the HoldCo Board; and the scope of certain representations and warranties.'],
  ['a3e0e0ae7cd5df4e115d2bfe75dde47b5e737a24f25b84153b0d486e74e26a65', '2020-10-25',
    'Inphi Board receives adviser updates and directs continued negotiations', 'advice', '800b1e7d6b8c288c1c7b75f05c1898aa82585564bd6a436d91a65e1a8dbd8c8b', [64],
    'Pillsbury summarised negotiations and remaining open issues: termination rights and fees, required efforts to obtain regulatory approvals, deal protection provisions, debt financing efforts, the outside termination date, the scope of certain representations and warranties, compensation matters for non-executive Inphi employees, and whether an Inphi Board member would join the HoldCo Board upon closing.'],
  ['4e9574ee94009752a2331ecd65ebd71089c555fd3b2fc23a4b8137781206b4f0', '2020-10-27',
    'Hogan Lovells delivers revised merger draft to Pillsbury', 'terms', '96ead92aa56e56dfa3b42c77890834c133a768d0a9431485ab182630d62779b8', [69, 70],
    'The revised draft also required Marvell to cause Inphi’s chief executive officer to join the HoldCo Board upon closing of the proposed transaction.'],
];

function lightweightNonPriceContext(draft, verifiedDraft) {
  const additions = new Map();
  for (const [suffix, date, title, section, claimSuffix, sources, text] of NON_PRICE_CONTEXT) {
    const id = 'occurrence:' + suffix;
    const event = verifiedDraft.events.find(row => row.id === id);
    const displayed = draft.events.find(row => row.id === id);
    const claim = event?.detail?.[section]?.find(row => row.id === 'combined-event-claim:' + claimSuffix);
    if (event?.card?.title !== title || displayed?.card?.title !== title
      || event.date.start !== date || displayed.date.start !== date || claim?.text !== text
      || JSON.stringify(claim.source_units) !== JSON.stringify(sources)
      || !sources.every(source => event.source_units.includes(source))) {
      throw Error('INPHI_NON_PRICE_EVIDENCE_CHANGED');
    }
    const points = additions.get(id) || [];
    points.push({ text: claim.text, record_ids: [claim.id], source_units: [...claim.source_units] });
    additions.set(id, points);
  }
  return { ...draft, events: draft.events.map(event => {
    const points = additions.get(event.id);
    if (!points) return event;
    const ids = new Set(points.flatMap(point => point.record_ids));
    return { ...event, card: { ...event.card, points: [
      ...(event.card.points || []).filter(point => !point.record_ids?.some(id => ids.has(id))), ...points,
    ] } };
  }) };
}

function lightweightInphiDraftTerms(draft, verifiedDraft) {
  const id = 'occurrence:78059b5b56e834418d0994a2c836ed2110c004d760b1640d879747812e74b8e4';
  const title = 'Pillsbury sends revised merger agreement draft to Hogan Lovells';
  const event = verifiedDraft.events.find(row => row.id === id);
  const displayed = draft.events.find(row => row.id === id);
  if (event?.card?.title !== title || displayed?.card?.title !== title
    || event.date.start !== '2020-10-17' || JSON.stringify(event.source_units) !== '[51]') {
    throw Error('INPHI_DRAFT_TERM_EVIDENCE_CHANGED');
  }
  const expected = [
    ['ef04288913f2d5f2bf3154e9a0139666078acd1cc24badcb2b1164a05b823d02',
      'The October 17 draft proposed a fee payable by Marvell to Inphi equal to 7.5% of Inphi’s enterprise value if Marvell’s shareholders did not approve the transaction.'],
    ['b59aaf1386b708feb65bf62b42f6f3c5e3d613210b9880aa2f245a1c1724bc95',
      'The draft also proposed a regulatory termination fee payable by Marvell to Inphi equal to 7.5% of Inphi’s enterprise value if the merger agreement terminated because necessary regulatory approvals were not obtained, plus an additional fee in specified circumstances.'],
  ];
  const points = expected.map(([suffix, text]) => {
    const claim = event.detail.terms.find(row => row.id === 'combined-event-claim:' + suffix);
    if (claim?.text !== text || claim.topic !== 'Term' || JSON.stringify(claim.source_units) !== '[51]') {
      throw Error('INPHI_DRAFT_TERM_EVIDENCE_CHANGED');
    }
    return { text: claim.text, record_ids: [claim.id], source_units: [...claim.source_units] };
  });
  const ids = new Set(points.flatMap(point => point.record_ids));
  const presented = { ...draft, events: draft.events.map(row => row.id !== id ? row : {
    ...row, card: { ...row.card, points: [
      ...row.card.points.filter(point => !point.record_ids.some(recordId => ids.has(recordId))), ...points,
    ] },
  }) };
  return lightweightNonPriceContext(presented, verifiedDraft);
}

function withInphiPresentationDemand(reading) {
  const pages=new WeakMap();
  return Object.freeze({ ...reading, async readPage(selection) {
    const page=await reading.readPage(selection);
    if(!pages.has(page))pages.set(page,Object.freeze({...page,preview:Object.freeze({...page.preview,
      draft:inphiDraftCardCopy(page.preview.draft)})}));
    return pages.get(page);
  }, async demand(selection, input) {
    const raw = await reading.demand(selection, input);
    const result=Array.isArray(raw.events)?{...raw,events:raw.events.map(inphiEventCardCopy)}:raw;
    if (input.mode !== 'view' || !['process', 'documents'].includes(input.view)) return result;
    const page = await reading.readPage(selection);
    const additional = input.view === 'process'
      ? page.preview.viewSelections.process.flatMap(row => row.event_ids)
      : page.preview.presentation.document_event_ids;
    const selected = new Set([...result.event_ids, ...additional]);
    const eventIds = page.preview.draft.events.filter(event => selected.has(event.id)).map(event => event.id);
    if (eventIds.length !== selected.size) throw Error('INPHI_PROCESS_PARTICIPANT_EVIDENCE_CHANGED');
    const byId = new Map((result.events || []).map(event => [event.id, event]));
    const missing = eventIds.filter(id => !byId.has(id));
    for (let index = 0; index < missing.length; index += READING_DEMAND_EVENT_BATCH_SIZE) {
      const batch = await reading.demand(selection, { mode: 'events', revision: input.revision,
        preview_id: input.preview_id, event_id: missing.slice(index, index + READING_DEMAND_EVENT_BATCH_SIZE) });
      for (const event of batch.events) {
        const displayed=inphiEventCardCopy(event);
        byId.set(event.id, input.view === 'process' ? processViewSummary(displayed) : displayed);
      }
    }
    const expanded = { ...result, event_ids: eventIds, events: eventIds.map(id => byId.get(id)),
      ...(input.view === 'process' ? { detail_scope: READING_DEMAND_PROCESS_SUMMARY_SCOPE } : {}) };
    if (expanded.events.some(event => !event)) throw Error('INPHI_PROCESS_PARTICIPANT_EVIDENCE_CHANGED');
    if (Buffer.byteLength(JSON.stringify(expanded)) > READING_DEMAND_MAX_BYTES) throw Error('READING_DEMAND_RESPONSE_TOO_LARGE');
    return expanded;
  } });
}

module.exports = { legalAdviserSelections, processParticipantSelections, documentEventIds, chronologicalInphiDraft, lightweightInphiDraftTerms, withInphiPresentationDemand };
