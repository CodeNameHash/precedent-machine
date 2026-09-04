const test = require('node:test');
const assert = require('node:assert/strict');

const { countDerivedBlockedExecutables, countDerivedBlockedGroups, deriveGroupStatus, getChildProgressState } = require('../lib/admin/programme-derivation');

function row(id, extra = {}) {
  return {
    id,
    name: id,
    lane: 'programme',
    status: 'not_started',
    start_after: [],
    completion_requires: [],
    decision_requires: [],
    ...extra
  };
}

function parent(id, children, extra = {}) {
  return row(id, { children, ...extra });
}

function decision(id, status = 'open') {
  return { id, name: id, status };
}

test('W1 parent stays unblocked while earlier children can run before the close decision', () => {
  const roadmap = {
    workstreams: [
      parent('W1', [
        row('W1-1'),
        row('W1-2', { start_after: ['W1-1'] }),
        row('W1-3', { start_after: ['W1-1', 'W1-2'] }),
        row('W1-4', { start_after: ['W1-3'], decision_requires: ['D-W1-SCOPE-INTERFACE'] })
      ])
    ],
    decision_gates: [decision('D-W1-SCOPE-INTERFACE', 'open')]
  };
  const derived = deriveGroupStatus(roadmap.workstreams[0], roadmap, null);
  assert.equal(derived.status, 'not_started');
  assert.deepEqual(derived.runnableChildren.sort(), ['W1-1']);
  assert.match(derived.blocker, /^Close blockers:/);
  assert.match(derived.blocker, /nested decision W1-4 → D-W1-SCOPE-INTERFACE \(open\)/);
});

test('children inherit their parent start blockers', () => {
  const roadmap = {
    workstreams: [
      row('W2B'),
      parent('W2', [row('W2-1')], { start_after: ['W2B'] })
    ],
    decision_gates: []
  };
  const progress = getChildProgressState(roadmap.workstreams[1].children[0], roadmap);
  assert.equal(progress.runnable, false);
  assert.deepEqual(progress.startBlockers.map((item) => item.id), ['W2B']);
  assert.equal(progress.executionLabel, 'Blocked from start by W2B');
});

test('rejected and superseded decisions remain visible close blockers', () => {
  for (const status of ['rejected', 'superseded']) {
    const roadmap = {
      workstreams: [row('W1-4', { decision_requires: ['D-W1-SCOPE-INTERFACE'] })],
      decision_gates: [decision('D-W1-SCOPE-INTERFACE', status)]
    };
    const progress = getChildProgressState(roadmap.workstreams[0], roadmap);
    assert.equal(progress.runnable, true);
    assert.deepEqual(progress.decisionBlockers.map((item) => item.status), [status]);
    assert.equal(progress.executionLabel, `Runnable now, blocked from close by D-W1-SCOPE-INTERFACE (${status})`);
  }
});

test('W4 parent shows DA blocker as a close blocker without hiding runnable child work', () => {
  const roadmap = {
    workstreams: [
      row('DA-R1', { lane: 'deal_terms_external', status: 'not_started' }),
      parent('W4', [
        row('W4-0', { start_after: ['W2R'] }),
        row('W4-1', { start_after: ['W2R'], completion_requires: ['W4-0', 'DA-R1'] })
      ], {
        start_after: ['W2R'],
        completion_requires: ['DA-R1']
      }),
      row('W2R', { status: 'complete' })
    ],
    decision_gates: []
  };
  const derived = deriveGroupStatus(roadmap.workstreams[1], roadmap, null);
  assert.notEqual(derived.status, 'blocked');
  assert.deepEqual(derived.runnableChildren.sort(), ['W4-0', 'W4-1']);
  assert.match(derived.blocker, /external DA-R1/);
  assert.match(derived.blocker, /nested external W4-1 → DA-R1/);
});

test('W12 parent stays startable when one child has a nested external close blocker', () => {
  const roadmap = {
    workstreams: [
      row('DA-R250', { lane: 'deal_terms_external', status: 'not_started' }),
      parent('W12', [
        row('W12-1'),
        row('W12-2', { completion_requires: ['DA-R250'] }),
        row('W12-3', { start_after: ['W12-1'] })
      ]),
    ],
    decision_gates: []
  };
  const derived = deriveGroupStatus(roadmap.workstreams[1], roadmap, null);
  assert.equal(derived.status, 'not_started');
  assert.deepEqual(derived.runnableChildren.sort(), ['W12-1', 'W12-2']);
  assert.match(derived.blocker, /nested external W12-2 → DA-R250/);
});

test('compact external dependency inputs still drive child blocker derivation', () => {
  const roadmap = {
    workstreams: [
      parent('W12', [
        row('W12-1'),
        row('W12-2', { completion_requires: ['DA-R250'] })
      ])
    ],
    external_dependencies: {
      'DA-R250': {
        id: 'DA-R250',
        name: 'DA-R250',
        lane: 'deal_terms_external',
        status: 'not_started',
        work_type: 'external_dependency',
        external_ref: 'Producer package'
      }
    },
    decision_gates: []
  };
  const progress = getChildProgressState(roadmap.workstreams[0].children[1], roadmap);
  const derived = deriveGroupStatus(roadmap.workstreams[0], roadmap, null);
  assert.deepEqual(progress.closeBlockers.map((item) => item.id), ['DA-R250']);
  assert.equal(progress.executionLabel, 'Runnable now, blocked from close by DA-R250');
  assert.match(derived.blocker, /nested external W12-2 → DA-R250/);
});

test('W13 parent does not become blocked from generated or external close blockers while a child can still run', () => {
  const roadmap = {
    workstreams: [
      row('DA-RU', { lane: 'deal_terms_external', status: 'not_started' }),
      parent('W13', [
        row('W13-1'),
        row('W13-2', { start_after: ['W13-1'] }),
        row('W13-3', { completion_requires: ['W13-2', 'DA-RU'] })
      ], {
        generated_children: {
          plan_path: 'docs/reports/public-universe-plan.json',
          id_pattern: 'W13-T*',
          result_root: 'docs/reports/public-universe-tranches',
          completion_evidence_path: 'docs/reports/public-universe-completion.json',
          completion_reducer_child_id: 'W13-3',
          terminal_outcomes: ['complete'],
          non_terminal_outcomes: ['pending']
        }
      })
    ],
    decision_gates: []
  };
  const generatedSummary = { missing: ['docs/reports/public-universe-completion.json'], blockingCount: 0, ready: false };
  const derived = deriveGroupStatus(roadmap.workstreams[1], roadmap, generatedSummary);
  assert.equal(derived.status, 'not_started');
  assert.deepEqual(derived.runnableChildren.sort(), ['W13-1', 'W13-3']);
  assert.match(derived.blocker, /Close blockers:/);
  assert.match(derived.blocker, /nested external W13-3 → DA-RU/);
  assert.match(derived.blocker, /generated work missing docs\/reports\/public-universe-completion\.json/);
});

test('generated work with unknown states cannot make a completed parent look complete', () => {
  const roadmap = {
    workstreams: [
      parent('W13', [
        row('W13-1', { status: 'complete' }),
        row('W13-2', { status: 'complete', start_after: ['W13-1'] }),
        row('W13-3', { status: 'complete', completion_requires: ['DA-RU'] })
      ], {
        generated_children: {
          plan_path: 'docs/reports/public-universe-plan.json',
          id_pattern: 'W13-T*',
          result_root: 'docs/reports/public-universe-tranches',
          completion_evidence_path: 'docs/reports/public-universe-completion.json',
          completion_reducer_child_id: 'W13-3',
          terminal_outcomes: ['accepted'],
          non_terminal_outcomes: ['repair_pending']
        }
      }),
      row('DA-RU', { lane: 'deal_terms_external', status: 'complete' })
    ],
    decision_gates: []
  };
  const generatedSummary = {
    missing: [],
    blockingCount: 0,
    blockingStates: [],
    unknownCount: 1,
    unknownStates: ['mystery 1'],
    validationError: 'W13/W13-T001/deal-001 has unknown state mystery',
    ready: false
  };
  const derived = deriveGroupStatus(roadmap.workstreams[0], roadmap, generatedSummary);
  assert.equal(derived.status, 'in_progress');
  assert.match(derived.blocker, /generated work unknown 1/);
  assert.match(derived.blocker, /generated work invalid W13\/W13-T001\/deal-001 has unknown state mystery/);
});

test('child progress keeps start blockers separate from close blockers', () => {
  const roadmap = {
    workstreams: [
      row('W2', { status: 'not_started' }),
      row('DA-R50', { lane: 'deal_terms_external', status: 'not_started' }),
      parent('W10', [
        row('W10-4', { start_after: ['W2'], completion_requires: ['DA-R50'] })
      ])
    ],
    decision_gates: []
  };
  const progress = getChildProgressState(roadmap.workstreams[2].children[0], roadmap);
  assert.deepEqual(progress.startBlockers.map((item) => item.id), ['W2']);
  assert.deepEqual(progress.closeBlockers.map((item) => item.id), ['DA-R50']);
  assert.equal(progress.executionLabel, 'Blocked from start by W2');
});

test('child progress shows runnable-now with close blockers when start blockers are clear', () => {
  const roadmap = {
    workstreams: [
      row('DA-R50', { lane: 'deal_terms_external', status: 'not_started' }),
      parent('W10', [
        row('W10-4', { completion_requires: ['DA-R50'] })
      ])
    ],
    decision_gates: []
  };
  const progress = getChildProgressState(roadmap.workstreams[1].children[0], roadmap);
  assert.deepEqual(progress.startBlockers, []);
  assert.deepEqual(progress.closeBlockers.map((item) => item.id), ['DA-R50']);
  assert.equal(progress.executionLabel, 'Runnable now, blocked from close by DA-R50');
});

test('group status exposes next runnable child and blocking child label', () => {
  const roadmap = {
    workstreams: [
      row('W2', { status: 'complete' }),
      row('DA-R50', { lane: 'deal_terms_external', status: 'not_started' }),
      parent('W10', [
        row('W10-1', { status: 'complete' }),
        row('W10-4', { start_after: ['W10-1'], completion_requires: ['DA-R50'] }),
        row('W10-5', { start_after: ['W10-4'], decision_requires: ['D-W10-INTERNAL-PROOF-APPROVAL'] })
      ])
    ],
    decision_gates: [decision('D-W10-INTERNAL-PROOF-APPROVAL', 'open')]
  };
  const derived = deriveGroupStatus(roadmap.workstreams[2], roadmap, null);
  assert.equal(derived.nextRunnableChild, null);
  assert.match(derived.blockingChildLabel, /^W10-4: Runnable now, blocked from close by DA-R50$/);
});

test('derived blocked counts use live blocker state, not only raw status', () => {
  const roadmap = {
    workstreams: [
      row('DA-RU', { lane: 'deal_terms_external', status: 'external' }),
      parent('W12', [
        row('W12-1', { start_after: ['W2'] }),
        row('W12-2', { completion_requires: ['DA-RU'] })
      ]),
      row('W2', { status: 'not_started' })
    ],
    decision_gates: []
  };
  const derivedMeta = {
    W12: deriveGroupStatus(roadmap.workstreams[1], roadmap, null)
  };
  assert.equal(countDerivedBlockedExecutables([roadmap.workstreams[1]], roadmap, derivedMeta), 2);
  assert.equal(countDerivedBlockedGroups([roadmap.workstreams[1]], derivedMeta), 0);
});
