// R6 holdings unit tests (DATA-MODEL-V2.md §4.2 R6, D7). No DB/LLM.
const test = require('node:test');
const assert = require('node:assert');
const { resolveHoldings, stakeNear, holderKind } = require('../lib/resolve/holdings');

let nextId = 0;
function mention(over) {
  nextId += 1;
  return { id: `m-${nextId}`, event_type: 'board_meeting', verbatim_span: '', actors: [], ...over };
}

const TARGET_ID = 'a-target';

test('R6: target shareholder with stated stake produces a holding with verbatim stake_text', () => {
  const m = mention({
    verbatim_span:
      'Scopia Capital Management, which beneficially owned approximately 8.3% of the outstanding common stock, delivered a letter to the board.',
    event_type: 'activist_position_disclosed',
    actors: [{ actor_id: 'a-scopia', role: 'activist', name: 'Scopia' }],
  });
  const { holdings } = resolveHoldings({
    mentions: [m],
    targetActorId: TARGET_ID,
    bidderActorIds: new Set(),
  });
  assert.strictEqual(holdings.length, 1);
  const h = holdings[0];
  assert.strictEqual(h.holder_actor_id, 'a-scopia');
  assert.strictEqual(h.subject_actor_id, TARGET_ID);
  assert.strictEqual(h.stake_pct, 8.3);
  assert.match(h.stake_text, /8\.3\s?%/);
  assert.strictEqual(h.holder_kind, 'activist');
});

test('R6: voting/support-agreement shareholders become holdings (the R5 exclusion routes here)', () => {
  const m = mention({
    event_type: 'related_party_agreement_disclosed',
    verbatim_span:
      'Entities affiliated with ARCH Venture Partners and Validae Health, L.P. would be required to enter into voting and support agreements for the proposed transaction as a condition to signing.',
    actors: [
      { actor_id: 'a-pfizer', role: 'bidder', name: 'Pfizer' },
      { actor_id: 'a-arch', role: 'target_shareholder', name: 'ARCH Venture Partners' },
      { actor_id: 'a-validae', role: 'target_shareholder', name: 'Validae Health, L.P.' },
    ],
  });
  const { holdings } = resolveHoldings({
    mentions: [m],
    targetActorId: TARGET_ID,
    bidderActorIds: new Set(['a-pfizer']),
  });
  const names = holdings.map((h) => h.holder_name).sort();
  assert.deepStrictEqual(names, ['ARCH Venture Partners', 'Validae Health, L.P.']);
  for (const h of holdings) assert.strictEqual(h.subject_actor_id, TARGET_ID);
});

test('R6: bidder shareholders attach to the bidder, not the target (Heinz/Kraft pattern)', () => {
  const m = mention({
    verbatim_span: 'Berkshire Hathaway and 3G Capital, the controlling stockholders of Parent, committed additional equity financing.',
    actors: [
      { actor_id: 'a-brk', role: 'bidder_shareholder', name: 'Berkshire Hathaway' },
      { actor_id: 'a-parent', role: 'bidder', name: 'Parent' },
    ],
  });
  const { holdings } = resolveHoldings({
    mentions: [m],
    targetActorId: TARGET_ID,
    bidderActorIds: new Set(['a-parent']),
  });
  assert.strictEqual(holdings[0].subject_actor_id, 'a-parent');
});

test('R6: unresolvable subject goes to the review queue, never a fabricated row', () => {
  const m = mention({
    verbatim_span: 'A large stockholder expressed support for the transaction.',
    actors: [{ actor_id: 'a-holder', role: 'target_shareholder', name: 'RMS, Limited Partnership' }],
  });
  const { holdings, flags } = resolveHoldings({
    mentions: [m],
    targetActorId: null,
    bidderActorIds: new Set(),
  });
  assert.strictEqual(holdings.length, 0);
  assert.ok(flags.some((f) => f.flag === 'holding_missing_subject' && f.mention_id === m.id));
});

test('R6: repeat mentions of one holder merge into a single row with all sources', () => {
  const a = mention({
    verbatim_span: 'Dell expressed its support for the transaction as majority stockholder.',
    actors: [{ actor_id: 'a-dell', role: 'target_shareholder', name: 'Dell' }],
  });
  const b = mention({
    verbatim_span: 'Dell, which beneficially owned approximately 79.3% of the outstanding shares, executed a written consent.',
    actors: [{ actor_id: 'a-dell', role: 'target_shareholder', name: 'Dell' }],
  });
  const { holdings } = resolveHoldings({
    mentions: [a, b],
    targetActorId: TARGET_ID,
    bidderActorIds: new Set(),
  });
  assert.strictEqual(holdings.length, 1);
  assert.strictEqual(holdings[0].stake_pct, 79.3); // filled in by the later mention
  assert.deepStrictEqual(holdings[0].source_mention_ids, [a.id, b.id]);
});

test('stakeNear: percentage is only taken from near the holder name', () => {
  const far =
    'Unrelated Fund owned 12% of another company. ' + 'x'.repeat(300) + ' Scopia delivered a letter.';
  assert.strictEqual(stakeNear(far, 'Scopia'), null);
});

test('holderKind heuristics', () => {
  assert.strictEqual(holderKind({ name: 'Ratner family stockholders' }, 'target_shareholder'), 'founder');
  assert.strictEqual(holderKind({ name: 'ARCH Venture Partners' }, 'target_shareholder'), 'institutional');
  assert.strictEqual(holderKind({ name: 'Mr. Unterseher' }, 'target_shareholder'), 'insider');
  assert.strictEqual(holderKind({ name: 'Starboard' }, 'activist'), 'activist');
});
