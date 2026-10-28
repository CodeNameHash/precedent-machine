'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
require.extensions['.css'] = module => { module.exports = {}; };
const { ScopedDealNarrative } = require('../components/storylines/ScopedDealNarrative');

const empty = () => ({ narrative_head_id: null, revisions: [] });
const draft = () => ({ narrative_head_id: 'saved-draft', revisions: [{
  narrative_revision_id: 'saved-draft', revision_kind: 'GENERATED',
  support_status: 'DRAFT', assertions: [{ text: 'Saved source-backed draft.', references: [] }]
}] });
const status = (value, version = 0) => ({ state: 'READY', result: { status: value, version } });
const tick = () => new Promise(resolve => setImmediate(resolve));
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
function text(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  return React.Children.toArray(node?.props?.children).map(text).join('');
}
function buttons(node, output = []) {
  if (!node || typeof node !== 'object') return output;
  if (node.type === 'button') output.push(node);
  React.Children.forEach(node.props?.children, child => buttons(child, output));
  return output;
}
function button(node, label) {
  const found = buttons(node).find(value => text(value) === label);
  assert.ok(found, `Missing button: ${label}`);
  return found;
}
function harness(t, client, renderComponent = null) {
  const names = ['useState', 'useRef', 'useMemo', 'useCallback', 'useEffect'];
  const original = Object.fromEntries(names.map(name => [name, React[name]]));
  const originalSetTimeout = global.setTimeout;
  const originalClearTimeout = global.clearTimeout;
  const hooks = [];
  const timers = new Map();
  let index = 0;
  let timerId = 0;
  let effects = [];
  let mounted = true;
  let writesAfterUnmount = 0;
  const equal = (left, right) => Array.isArray(left) && Array.isArray(right)
    && left.length === right.length && left.every((value, position) => Object.is(value, right[position]));
  React.useState = initial => {
    const position = index++;
    if (!hooks[position]) hooks[position] = { value: typeof initial === 'function' ? initial() : initial };
    return [hooks[position].value, next => {
      if (!mounted) writesAfterUnmount++;
      hooks[position].value = typeof next === 'function' ? next(hooks[position].value) : next;
    }];
  };
  React.useRef = initial => {
    const position = index++;
    if (!hooks[position]) hooks[position] = { ref: { current: initial } };
    return hooks[position].ref;
  };
  const memo = (factory, dependencies) => {
    const position = index++;
    if (!hooks[position] || !equal(hooks[position].dependencies, dependencies)) {
      hooks[position] = { value: factory(), dependencies };
    }
    return hooks[position].value;
  };
  React.useMemo = memo;
  React.useCallback = (callback, dependencies) => memo(() => callback, dependencies);
  React.useEffect = (callback, dependencies) => {
    const position = index++;
    if (!hooks[position] || !equal(hooks[position].dependencies, dependencies)) {
      effects.push(() => {
        hooks[position]?.cleanup?.();
        hooks[position] = { dependencies, cleanup: callback() };
      });
    }
  };
  global.setTimeout = (callback, milliseconds) => {
    const id = ++timerId;
    timers.set(id, { callback, milliseconds });
    return id;
  };
  global.clearTimeout = id => timers.delete(id);
  function unmount() {
    if (!mounted) return;
    mounted = false;
    hooks.forEach(hook => hook?.cleanup?.());
  }
  t.after(() => {
    unmount();
    names.forEach(name => { React[name] = original[name]; });
    global.setTimeout = originalSetTimeout;
    global.clearTimeout = originalClearTimeout;
  });
  return {
    render() {
      index = 0;
      effects = [];
      const tree = renderComponent ? renderComponent(client)
        : ScopedDealNarrative({ jobId: 'fixture-job', scopeView: {},
          evidenceLoader: async () => {}, client });
      effects.forEach(effect => effect());
      return tree;
    },
    timers,
    fireTimer() {
      assert.equal(timers.size, 1, 'Only one serial status timer may be pending');
      const [id, timer] = timers.entries().next().value;
      assert.equal(timer.milliseconds, 2000);
      timers.delete(id);
      timer.callback();
    },
    unmount,
    writesAfterUnmount: () => writesAfterUnmount
  };
}

test('saved wording check loads on click and discards a late response after leaving the version', async t => {
  const { NarrativeSupport } = require('../components/storylines/ScopedDealNarrative');
  const pending = deferred(); let calls = 0;
  const view = harness(t, { loadSupport: id => {
    assert.equal(id, 'selected-revision'); calls++; return pending.promise;
  } }, client => NarrativeSupport({ client,
    revision: { narrative_revision_id: 'selected-revision', assertions: [] } }));
  const initial = view.render(); assert.equal(calls, 0);
  const loading = button(initial, 'Saved wording check').props.onClick();
  assert.equal(calls, 1); assert.match(text(view.render()), /Loading check/);
  view.unmount();
  pending.resolve({ is_current_head: true, assessments: [] });
  await loading;
  assert.equal(view.writesAfterUnmount(), 0);
});

test('saved wording check shows explicit absence and a failure without implying review', async t => {
  const { NarrativeSupport } = require('../components/storylines/ScopedDealNarrative');
  let unavailable = false;
  const view = harness(t, { loadSupport: async () => {
    if (unavailable) throw Error('offline');
    return { is_current_head: true, assessments: [] };
  } }, client => NarrativeSupport({ client,
    revision: { narrative_revision_id: 'selected-revision', assertions: [] } }));
  await button(view.render(), 'Saved wording check').props.onClick();
  assert.match(text(view.render()), /No machine check is saved for this version/);
  unavailable = true;
  await button(view.render(), 'Saved wording check').props.onClick();
  assert.match(text(view.render()), /could not be loaded/);
  assert.doesNotMatch(text(view.render()), /Human-reviewed|No issues found/);
});

test('generation-status failure does not hide saved editable narrative history', async t => {
  const view = harness(t, { load: async () => draft(),
    loadGenerationStatus: async () => { throw new Error('queue unavailable'); } });
  view.render(); await tick();
  const tree = view.render();
  assert.match(text(tree), /Generated draft/);
  assert.match(text(tree), /Draft status is not available/);
  button(tree, 'Edit wording');
  assert.doesNotMatch(text(tree), /The saved summary could not be loaded/);
});

test('a reviewed version without eligible facts explains the limit without offering generation', async t => {
  let requests = 0;
  const view = harness(t, { load: async () => empty(),
    loadGenerationStatus: async () => status('NO_ELIGIBLE_FACTS'),
    requestGeneration: async () => { requests++; } });
  view.render(); await tick();
  const tree = view.render();
  assert.match(text(tree), /no positive facts that can support a draft/);
  assert.match(text(tree), /Review and publish at least one fact/);
  assert.ok(!buttons(tree).some(value => /Request draft|Retry same request/.test(text(value))));
  assert.equal(view.timers.size, 0);
  assert.equal(requests, 0);
});

test('uncertain generation admission retries the same operation and never approves wording', async t => {
  const operations = [];
  const view = harness(t, { load: async () => empty(),
    loadGenerationStatus: async () => status('NOT_RUN'),
    requestGeneration: async request => {
      operations.push(request);
      if (operations.length === 1) throw new Error('reply lost after save');
      return status('QUEUED');
    } });
  view.render(); await tick();
  await button(view.render(), 'Request draft').props.onClick();
  const failed = view.render();
  assert.match(text(failed), /could not be confirmed/);
  await button(failed, 'Retry same request').props.onClick();
  assert.equal(operations.length, 2);
  assert.deepEqual(operations[1], operations[0]);
  assert.equal(operations[0].expectedNarrativeHeadId, null);
  assert.match(operations[0].operationId, /^[a-f0-9-]{36}$/i);
  assert.match(text(view.render()), /Waiting for the private worker/);
  assert.doesNotMatch(text(view.render()), /Human-reviewed/);
});

test('pending generation refresh loads READY draft without a new generation request', async t => {
  let reads = 0;
  let statuses = 0;
  let requests = 0;
  const view = harness(t, { load: async () => ++reads === 1 ? empty() : draft(),
    loadGenerationStatus: async () => ++statuses === 1 ? status('QUEUED') : status('READY', 2),
    requestGeneration: async () => { requests++; } });
  view.render(); await tick(); view.render();
  view.fireTimer(); await tick();
  const tree = view.render();
  assert.equal(statuses, 2);
  assert.equal(reads, 2);
  assert.equal(requests, 0);
  assert.equal(view.timers.size, 0);
  assert.match(text(tree), /Generated draft loaded/);
  button(tree, 'Edit wording');
});

test('automatic status checks stop at their bound while manual checking remains available', async t => {
  let statuses = 0;
  const view = harness(t, { load: async () => empty(),
    loadGenerationStatus: async () => { statuses++; return status('QUEUED'); } });
  view.render(); await tick(); view.render();
  for (let check = 0; check < 30; check++) {
    view.fireTimer(); await tick(); view.render();
  }
  assert.equal(statuses, 31);
  assert.equal(view.timers.size, 0);
  await button(view.render(), 'Check draft status').props.onClick();
  view.render();
  assert.equal(statuses, 32);
  assert.equal(view.timers.size, 0);
});

test('manual and automatic checks do not overlap and unmount ignores a late status reply', async t => {
  let statuses = 0;
  const pending = deferred();
  const view = harness(t, { load: async () => empty(),
    loadGenerationStatus: async () => ++statuses === 1 ? status('QUEUED') : pending.promise });
  view.render(); await tick();
  const tree = view.render();
  const checking = button(tree, 'Check draft status').props.onClick();
  view.fireTimer();
  assert.equal(statuses, 2);
  view.unmount();
  assert.equal(view.timers.size, 0);
  pending.resolve(status('READY', 2));
  await checking; await tick();
  assert.equal(view.writesAfterUnmount(), 0);
});
