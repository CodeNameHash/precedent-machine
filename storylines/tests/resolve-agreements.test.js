// R3 agreement lineage unit tests (DATA-MODEL-V2.md §4.2 R3, D3). No DB/LLM.
const test = require('node:test');
const assert = require('node:assert');
const { resolveAgreements, agreementTypeOf, classifyVersionKind } = require('../lib/resolve/agreements');

let nextId = 0;
function mention(over) {
  nextId += 1;
  return {
    id: `m-${nextId}`,
    filing_version_id: 'fv-1',
    filing_seq: 0,
    char_start: nextId * 100,
    char_end: nextId * 100 + 50,
    event_type: 'negotiation_meeting',
    verbatim_span: '',
    actors: [],
    ...over,
  };
}

function occMap(entries) {
  return new Map(entries.map(([m, occ]) => [m.id, occ]));
}

test('R3: draft -> markup -> revised -> execution chains into one lineage with version_seq by date', () => {
  const bidder = { actor_id: 'a-shire', role: 'bidder', name: 'Shire' };
  const initial = mention({
    verbatim_span: 'Sullivan & Cromwell sent Ropes & Gray an initial draft of the merger agreement.',
    actors: [
      bidder,
      { actor_id: 'a-sc', role: 'bidder_legal_counsel', name: 'Sullivan & Cromwell' },
      { actor_id: 'a-rg', role: 'target_legal_counsel', name: 'Ropes & Gray' },
    ],
  });
  const markup = mention({
    verbatim_span: 'Ropes & Gray delivered a mark-up of the draft merger agreement to Sullivan & Cromwell.',
    actors: [
      bidder,
      { actor_id: 'a-rg', role: 'target_legal_counsel', name: 'Ropes & Gray' },
      { actor_id: 'a-sc', role: 'bidder_legal_counsel', name: 'Sullivan & Cromwell' },
    ],
  });
  const revised = mention({
    verbatim_span: 'Sullivan & Cromwell circulated a revised draft of the merger agreement.',
    actors: [bidder, { actor_id: 'a-sc', role: 'bidder_legal_counsel', name: 'Sullivan & Cromwell' }],
  });
  const executed = mention({
    event_type: 'agreement_signed',
    verbatim_span: 'The parties executed and delivered the merger agreement.',
    actors: [bidder, { actor_id: 'a-t', role: 'target', name: 'Dyax' }],
  });
  const occurrenceOf = occMap([
    [initial, { date_kind: 'stated', date_start: '2015-10-20' }],
    [markup, { date_kind: 'stated', date_start: '2015-10-25' }],
    [revised, { date_kind: 'interval', date_start: '2015-10-26', date_end: '2015-11-01' }],
    [executed, { date_kind: 'stated', date_start: '2015-11-02' }],
  ]);
  const { agreements } = resolveAgreements({
    mentions: [initial, markup, revised, executed],
    occurrenceOf,
  });
  const ma = agreements.find((a) => a.agreement_type === 'merger_agreement');
  assert.ok(ma);
  assert.strictEqual(ma.counterparty_actor_id, 'a-shire');
  assert.deepStrictEqual(
    ma.versions.map((v) => v.version_kind),
    ['initial_draft', 'markup', 'revised_draft', 'execution']
  );
  assert.deepStrictEqual(ma.versions.map((v) => v.version_seq), [1, 2, 3, 4]);
  // Interval-dated version carries no point date, only its date_kind.
  assert.strictEqual(ma.versions[2].occurred_on, null);
  assert.strictEqual(ma.versions[2].date_kind, 'interval');
  // Sender attribution: the counsel the span names first sends the draft.
  assert.strictEqual(ma.versions[0].sent_by_actor_id, 'a-sc');
  assert.strictEqual(ma.versions[1].sent_by_actor_id, 'a-rg');
});

test('R3 / D3: a bare "draft" span with no agreement named never becomes a document lineage', () => {
  const bare = mention({ verbatim_span: 'Counsel exchanged drafts and discussed open points.' });
  assert.strictEqual(agreementTypeOf(bare), null);
  const { agreements } = resolveAgreements({ mentions: [bare], occurrenceOf: new Map() });
  assert.strictEqual(agreements.length, 0);
});

test('R3: disclosure letters, NDAs, voting agreements and exclusivity map to their types', () => {
  assert.strictEqual(
    agreementTypeOf(
      mention({
        event_type: 'financial_advisor_disclosure_letter_delivered',
        verbatim_span: 'Goldman Sachs delivered a customary relationship disclosure letter.',
      })
    ),
    'disclosure_letter'
  );
  assert.strictEqual(
    agreementTypeOf(
      mention({
        event_type: 'nda_signed',
        verbatim_span: 'The parties entered into a confidentiality agreement.',
      })
    ),
    'nda'
  );
  assert.strictEqual(
    agreementTypeOf(
      mention({
        event_type: 'related_party_agreement_disclosed',
        verbatim_span:
          'Entities affiliated with ARCH Venture Partners would be required to enter into voting and support agreements.',
      })
    ),
    'voting_support'
  );
  assert.strictEqual(
    agreementTypeOf(
      mention({
        event_type: 'exclusivity_granted',
        verbatim_span: 'The Company granted exclusivity through an exclusivity letter.',
      })
    ),
    'exclusivity'
  );
});

test('R3: version_kind without a span cue is "unknown" and flagged, never guessed', () => {
  const vague = mention({
    verbatim_span: 'Counsel for the parties exchanged a further draft of the merger agreement.',
    actors: [{ actor_id: 'a-b', role: 'bidder', name: 'Parent' }],
  });
  assert.strictEqual(classifyVersionKind(vague, null), 'unknown');
  const { agreements, flags } = resolveAgreements({ mentions: [vague], occurrenceOf: new Map() });
  assert.strictEqual(agreements[0].versions[0].version_kind, 'unknown');
  assert.ok(flags.some((f) => f.flag === 'unclassified_version_kind' && f.mention_id === vague.id));
});

test('R3: assist may classify version_kind but only within the enum', () => {
  const vague = mention({
    verbatim_span: 'Counsel for the parties exchanged a further draft of the merger agreement.',
  });
  assert.strictEqual(classifyVersionKind(vague, { versionKind: () => 'revised_draft' }), 'revised_draft');
  assert.strictEqual(classifyVersionKind(vague, { versionKind: () => 'garbage' }), 'unknown');
  assert.strictEqual(classifyVersionKind(vague, { versionKind: () => null }), 'unknown');
});

test('R3: separate bidder threads produce separate agreements (per-counterparty lineage)', () => {
  const ndaA = mention({
    event_type: 'nda_signed',
    verbatim_span: 'The Company entered into a confidentiality agreement with Party A.',
    actors: [{ actor_id: 'a-pa', role: 'bidder', name: 'Party A' }],
  });
  const ndaB = mention({
    event_type: 'nda_signed',
    verbatim_span: 'The Company entered into a confidentiality agreement with Party B.',
    actors: [{ actor_id: 'a-pb', role: 'bidder', name: 'Party B' }],
  });
  const { agreements } = resolveAgreements({ mentions: [ndaA, ndaB], occurrenceOf: new Map() });
  const ndas = agreements.filter((a) => a.agreement_type === 'nda');
  assert.strictEqual(ndas.length, 2);
  assert.notStrictEqual(ndas[0].counterparty_actor_id, ndas[1].counterparty_actor_id);
});
