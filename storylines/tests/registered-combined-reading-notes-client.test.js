'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');

const tick = () => new Promise(resolve => setImmediate(resolve));
const revision = '1'.repeat(64);
const eventId = `occurrence:${'2'.repeat(64)}`;
const registrationId = `registered-combined-reading:${'3'.repeat(64)}`;
const bindingId = `registered-combined-reading-binding:${'4'.repeat(64)}`;
const requestContext = { selection_kind: 'COMBINED_READING',
  registration_key: 'metsera-combined-reading-v4', transaction_id: '5'.repeat(64),
  reading_revision: revision };

function nodes(root, predicate) {
  if (!root || typeof root !== 'object') return [];
  return [...(predicate(root) ? [root] : []),
    ...(root.children || []).flatMap(child => nodes(child, predicate))];
}

function harness(Component, props) {
  const states = [], refs = [], effects = [];
  let stateIndex = 0, refIndex = 0, effectIndex = 0, pending = [], active;
  const api = { state(initial) {
    const index = stateIndex++;
    if (!(index in states)) states[index] = initial;
    return [states[index], value => { states[index] = typeof value === 'function'
      ? value(states[index]) : value; }];
  }, ref(initial) { const index = refIndex++;
    return refs[index] || (refs[index] = { current: initial });
  }, effect(callback, deps) { const index = effectIndex++, prior = effects[index];
    if (!prior || deps.some((value, item) => value !== prior.deps[item])) {
      pending.push({ index, callback, deps });
    }
  }, render() { stateIndex = 0; refIndex = 0; effectIndex = 0; active = api;
    const tree = Component(props); active = null; return tree;
  }, flush() { const next = pending; pending = [];
    for (const item of next) { effects[item.index]?.cleanup?.();
      effects[item.index] = { deps: item.deps, cleanup: item.callback() }; } },
  setComponent(value) { Component = value; } };
  api.react = { ...React,
    createElement: (type, properties, ...children) => ({ type, props: properties || {},
      children: children.flat(Infinity) }),
    useState: initial => active.state(initial), useRef: initial => active.ref(initial),
    useEffect: (callback, deps) => active.effect(callback, deps) };
  return api;
}

test('registered comments load and save with the exact original target and binding', async () => {
  const reactPath = require.resolve('react');
  const componentPath = require.resolve('../components/storylines/DraftNoteEditor');
  const priorReact = require.cache[reactPath].exports;
  const priorComponent = require.cache[componentPath];
  const priorFetch = global.fetch, priorSession = global.sessionStorage;
  const calls = [];
  try {
    const replies = [{ text: 'Saved', version: 1 }, { text: 'Changed', version: 2 },
      { text: 'Changed', version: 2 }];
    global.fetch = async (url, options = {}) => {
      calls.push({ url, options });
      return { ok: true, status: 200, json: async () => ({ ...replies.shift(),
        registration_id: registrationId, binding_id: bindingId }) };
    };
    global.sessionStorage = { getItem() { return null; }, setItem() {},
      removeItem() {} };
    const props = { revision, eventId, sourceMode: 'shared',
      endpoint: '/api/storylines/registered-combined-reading-notes', requestContext,
      registrationId, bindingId, storage: 'server' };
    const actual = harness(null, props);
    require.cache[reactPath].exports = actual.react;
    delete require.cache[componentPath];
    actual.setComponent(require(componentPath).DraftNoteEditor);
    let tree = actual.render(); actual.flush(); await tick(); tree = actual.render();
    assert.ok(nodes(tree, node => node.props.role === 'status')
      .some(node => node.children.includes('Saved for this event.')));
    assert.ok(nodes(tree, node => node.type === 'p').some(node =>
      node.children.some(value => typeof value === 'string' && value.startsWith('Saved privately'))));
    assert.doesNotMatch(JSON.stringify(tree), /Saved locally|Saved on this machine/);
    const url = new URL(calls[0].url, 'http://local');
    assert.equal(url.pathname, '/api/storylines/registered-combined-reading-notes');
    for (const [key, value] of Object.entries(requestContext)) {
      assert.equal(url.searchParams.get(key), value);
    }
    assert.equal(url.searchParams.get('eventId'), eventId);
    assert.equal(url.searchParams.has('source'), false);
    nodes(tree, node => node.type === 'textarea')[0].props.onChange({ target: {
      value: 'Changed' } });
    tree = actual.render();
    await nodes(tree, node => node.type === 'button')[0].props.onClick();
    assert.equal(calls[1].options.method, 'PUT');
    assert.equal(calls[1].options.credentials, 'same-origin');
    assert.deepEqual(JSON.parse(calls[1].options.body), { ...requestContext, eventId,
      text: 'Changed', version: 1 });
    tree = actual.render();
    assert.ok(nodes(tree, node => node.props.role === 'status')
      .some(node => node.children.includes('Saved for this event.')));
    props.storage = 'local';
    actual.render(); actual.flush();
    await tick(); tree = actual.render();
    assert.ok(nodes(tree, node => node.props.role === 'status')
      .some(node => node.children.includes('Saved locally for this draft.')));
    assert.ok(nodes(tree, node => node.type === 'p').some(node =>
      node.children.includes('Saved on this machine for this exact draft. It does not change extracted facts or comments on older records.')));
  } finally {
    require.cache[reactPath].exports = priorReact;
    if (priorComponent) require.cache[componentPath] = priorComponent;
    else delete require.cache[componentPath];
    global.fetch = priorFetch;
    if (priorSession === undefined) delete global.sessionStorage;
    else global.sessionStorage = priorSession;
  }
});

test('registered comments reject a response from another binding', async () => {
  const reactPath = require.resolve('react');
  const componentPath = require.resolve('../components/storylines/DraftNoteEditor');
  const priorReact = require.cache[reactPath].exports;
  const priorComponent = require.cache[componentPath];
  const priorFetch = global.fetch, priorSession = global.sessionStorage;
  try {
    global.fetch = async () => ({ ok: true, status: 200, json: async () => ({
      text: 'Wrong', version: 1, registration_id: registrationId,
      binding_id: `registered-combined-reading-binding:${'9'.repeat(64)}` }) });
    global.sessionStorage = { getItem() { return null; }, setItem() {},
      removeItem() {} };
    const props = { revision, eventId, sourceMode: 'shared',
      endpoint: '/api/storylines/registered-combined-reading-notes', requestContext,
      registrationId, bindingId };
    let active;
    const states = [], effects = [];
    require.cache[reactPath].exports = { ...React,
      createElement: (type, properties, ...children) => ({ type,
        props: properties || {}, children: children.flat(Infinity) }),
      useState: initial => { const index = states.length; states.push(initial);
        return [states[index], value => { states[index] = value; }]; },
      useRef: initial => ({ current: initial }),
      useEffect: callback => { effects.push(callback); } };
    delete require.cache[componentPath];
    require(componentPath).DraftNoteEditor(props);
    effects[0](); await tick();
    assert.equal(states[3], 'Could not load the saved comment. Reopen Comments to try again.');
  } finally {
    require.cache[reactPath].exports = priorReact;
    if (priorComponent) require.cache[componentPath] = priorComponent;
    else delete require.cache[componentPath];
    global.fetch = priorFetch;
    if (priorSession === undefined) delete global.sessionStorage;
    else global.sessionStorage = priorSession;
  }
});
