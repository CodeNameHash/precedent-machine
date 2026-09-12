'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

function fakeReactHarness() {
  let active = null;
  const reactPath = require.resolve('react');
  const original = require('react');
  const cached = require.cache[reactPath];
  const fake = {
    createElement(type, props, ...children) {
      return { type, props: props || {}, children: children.flat(Infinity)
        .filter(value => value !== false && value !== null && value !== undefined) };
    },
    useState(initial) { return active.useState(initial); },
    useRef(initial) { return active.useRef(initial); },
    useEffect(callback, dependencies) { return active.useEffect(callback, dependencies); }
  };
  cached.exports = fake;
  const componentPath = require.resolve('../components/storylines/ItemComments');
  delete require.cache[componentPath];
  const loaded = require(componentPath);
  cached.exports = original;
  delete require.cache[componentPath];

  function create(Component, props, initialStates = {}) {
    const states = [];
    const refs = [];
    const effects = [];
    let pendingEffects = [];
    let stateCursor = 0;
    let refCursor = 0;
    let effectCursor = 0;
    const harness = {
      useState(initial) {
        const index = stateCursor++;
        if (!(index in states)) states[index] = Object.hasOwn(initialStates, index)
          ? initialStates[index] : typeof initial === 'function' ? initial() : initial;
        return [states[index], value => {
          states[index] = typeof value === 'function' ? value(states[index]) : value;
        }];
      },
      useRef(initial) {
        const index = refCursor++;
        if (!refs[index]) refs[index] = { current: initial };
        return refs[index];
      },
      useEffect(callback, dependencies) {
        const index = effectCursor++;
        if (!effects[index] || dependencies.some((value, ordinal) => value !== effects[index][ordinal])) {
          effects[index] = dependencies; pendingEffects.push(callback);
        }
      },
      render(nextProps) {
        if (nextProps) props = { ...props, ...nextProps };
        stateCursor = 0; refCursor = 0; effectCursor = 0; active = harness;
        try {
          const tree = Component(props);
          const callbacks = pendingEffects; pendingEffects = [];
          callbacks.forEach(callback => callback());
          return tree;
        } finally { active = null; }
      }
    };
    return harness;
  }
  return { ...loaded, create };
}

function nodes(root, predicate, found = []) {
  if (!root || typeof root !== 'object') return found;
  if (predicate(root)) found.push(root);
  for (const child of root.children || []) nodes(child, predicate, found);
  return found;
}

function text(root) {
  if (typeof root === 'string' || typeof root === 'number') return String(root);
  return (root?.children || []).map(text).join('');
}

const tick = () => new Promise(resolve => setImmediate(resolve));
const occurrenceId = `occurrence:${'1'.repeat(64)}`;
const commentId = `ordinary-item-comment:${'2'.repeat(64)}`;
const requestId = '11111111-1111-4111-8111-111111111111';
const savedComment = { comment_id: commentId, comment_request_id: requestId,
  text: 'Persisted after refresh.', created_at: '2026-09-12T17:30:00.000Z' };
const styles = new Proxy({}, { get: (_target, key) => String(key) });

test('an open Inspection editor is visible without loading every comment history', async () => {
  const { ItemComments, create } = fakeReactHarness();
  let reads = 0;
  const view = create(ItemComments, { occurrenceId, styles, hideButton: true,
    controlledOpen: true, deferInitialRead: true,
    loadComments: async () => { reads += 1; return { comments: [], next_cursor: null }; },
    async saveComment() {} });
  let tree = view.render();
  assert.equal(nodes(tree, node => node.type === 'section')[0].props.hidden, false);
  assert.equal(nodes(tree, node => node.type === 'textarea').length, 1);
  assert.equal(reads, 0);
  const load = nodes(tree, node => node.type === 'button'
    && text(node) === 'Load saved comments')[0];
  load.props.onClick();
  await tick();
  tree = view.render();
  assert.equal(reads, 1);
  assert.match(text(tree), /No comments yet\./);
});

test('date-column controls can open comments without losing unsaved text when another panel opens', async () => {
  const { ItemComments, create } = fakeReactHarness();
  let reads = 0;
  const view = create(ItemComments, { occurrenceId, styles, hideButton: true, controlledOpen: true,
    loadComments: async () => { reads += 1; return { comments: [], next_cursor: null }; },
    async saveComment() {} });
  view.render(); await tick();
  let tree = view.render();
  assert.equal(nodes(tree, node => node.type === 'section')[0].props.hidden, false);
  assert.equal(nodes(tree, node => node.type === 'button' && text(node) === 'Comments').length, 0);
  nodes(tree, node => node.type === 'textarea')[0].props.onChange({ target: { value: 'Keep my draft' } });
  view.render({ controlledOpen: false });
  tree = view.render();
  assert.equal(nodes(tree, node => node.type === 'section')[0].props.hidden, true);
  view.render({ controlledOpen: true });
  tree = view.render();
  assert.equal(nodes(tree, node => node.type === 'textarea')[0].props.value, 'Keep my draft');
  assert.equal(reads, 1);
});

test('opening a fresh row reads and shows a persisted comment with accessible controls', async () => {
  const { ItemComments, create } = fakeReactHarness();
  const reads = [];
  const view = create(ItemComments, { occurrenceId, styles,
    loadComments: async input => { reads.push(input); return {
      comments: [savedComment], next_cursor: null }; }, async saveComment() {} });
  let tree = view.render();
  let buttons = nodes(tree, node => node.type === 'button');
  const panel = nodes(tree, node => node.type === 'section')[0];
  assert.equal(text(buttons[0]), 'Comments');
  assert.equal(buttons[0].props['aria-expanded'], false);
  assert.equal(buttons[0].props['aria-controls'], panel.props.id);
  assert.equal(panel.props.hidden, true);
  buttons[0].props.onClick();
  await tick();
  tree = view.render();
  buttons = nodes(tree, node => node.type === 'button');
  assert.deepEqual(reads, [{ occurrenceId, after: null }]);
  assert.equal(buttons[0].props['aria-expanded'], true);
  assert.equal(nodes(tree, node => node.type === 'section')[0].props.hidden, false);
  assert.match(text(tree), /Comments \(1\)/);
  assert.match(text(tree), /Persisted after refresh\./);
  const label = nodes(tree, node => node.type === 'label')[0];
  const textarea = nodes(tree, node => node.type === 'textarea')[0];
  assert.equal(label.props.htmlFor, textarea.props.id);
  assert.equal(textarea.props.maxLength, 5000);
});

test('a failed save keeps text and reuses the exact request identity on retry', async () => {
  const { ItemComments, create } = fakeReactHarness();
  const saves = [];
  const view = create(ItemComments, { occurrenceId, styles,
    loadComments: async () => ({ comments: [], next_cursor: null }),
    saveComment: async input => {
      saves.push(input);
      if (saves.length === 1) throw new Error('lost reply');
      return { comment: { ...savedComment, comment_request_id: input.commentRequestId,
        text: input.text } };
    } });
  let tree = view.render();
  nodes(tree, node => node.type === 'button')[0].props.onClick();
  await tick();
  tree = view.render();
  const textarea = nodes(tree, node => node.type === 'textarea')[0];
  textarea.props.onChange({ target: { value: '  Preserve this draft.  ' } });
  tree = view.render();
  let form = nodes(tree, node => node.type === 'form')[0];
  await form.props.onSubmit({ preventDefault() {} });
  tree = view.render();
  assert.equal(nodes(tree, node => node.type === 'textarea')[0].props.value,
    '  Preserve this draft.  ');
  assert.match(text(tree), /Retry saving comment/);
  assert.equal(nodes(tree, node => node.props?.role === 'alert').length, 1);
  form = nodes(tree, node => node.type === 'form')[0];
  await form.props.onSubmit({ preventDefault() {} });
  tree = view.render();
  assert.equal(saves.length, 2);
  assert.equal(saves[0].commentRequestId, saves[1].commentRequestId);
  assert.match(saves[0].commentRequestId,
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.equal(saves[0].text, 'Preserve this draft.');
  assert.deepEqual(saves[1], saves[0]);
  assert.equal(nodes(tree, node => node.type === 'textarea')[0].props.value, '');
  assert.match(text(tree), /Preserve this draft\./);
  assert.match(text(tree), /Comment saved\./);
});

test('row state is isolated and comment text is always a React text child', async () => {
  const { ItemComments, create } = fakeReactHarness();
  const reads = [];
  const first = create(ItemComments, { occurrenceId, styles,
    loadComments: async input => { reads.push(input); return {
      comments: [], next_cursor: null }; }, async saveComment() {} });
  const otherOccurrenceId = `occurrence:${'3'.repeat(64)}`;
  const second = create(ItemComments, { occurrenceId: otherOccurrenceId, styles,
    loadComments: async input => { reads.push(input); return {
      comments: [], next_cursor: null }; }, async saveComment() {} });
  nodes(first.render(), node => node.type === 'button')[0].props.onClick();
  await tick();
  assert.deepEqual(reads, [{ occurrenceId, after: null }]);
  const secondTree = second.render();
  assert.equal(nodes(secondTree, node => node.type === 'section')[0].props.hidden, true);
  assert.equal(nodes(secondTree, node => node.type === 'textarea')[0].props.value, '');

  const dangerous = '<img src=x onerror=alert(1)>';
  const seeded = create(ItemComments, { occurrenceId, styles,
    loadComments: async () => ({ comments: [{ ...savedComment, text: dangerous }],
      next_cursor: null }), async saveComment() {} });
  nodes(seeded.render(), node => node.type === 'button')[0].props.onClick();
  await tick();
  const seededTree = seeded.render();
  const commentText = nodes(seededTree, node => node.type === 'p'
    && node.props.className === 'itemCommentText')[0];
  assert.equal(commentText.children[0], dangerous);
  assert.equal(nodes(seededTree, node => Object.hasOwn(node.props || {},
    'dangerouslySetInnerHTML')).length, 0);
});

test('mergeComments removes replay duplicates and keeps deterministic time order', () => {
  const { mergeComments } = fakeReactHarness();
  const earlier = { ...savedComment, comment_id: `ordinary-item-comment:${'4'.repeat(64)}`,
    created_at: '2026-09-12T16:30:00.000Z', text: 'Earlier.' };
  assert.deepEqual(mergeComments([savedComment], [earlier, savedComment]),
    [earlier, savedComment]);
});
