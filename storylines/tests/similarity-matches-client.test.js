'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), React = require('react');
const tick = () => new Promise(resolve => setImmediate(resolve));
const nodes = (root, match) => !root || typeof root !== 'object' ? []
  : [...(match(root) ? [root] : []), ...(root.children || []).flatMap(child => nodes(child, match))];

test('similarity requests retain scope, reject stale results and show facts separately from passages', async () => {
  const reactPath = require.resolve('react'), modulePath = require.resolve('../components/storylines/SimilarityMatches');
  const priorReact = require.cache[reactPath].exports, priorModule = require.cache[modulePath], priorFetch = global.fetch;
  const states = [], refs = [], effects = [], requests = []; let si, ri, mounted = false;
  try {
    require.cache[reactPath].exports = { ...React,
      createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
      useState(initial) { const i = si++; if (!(i in states)) states[i] = initial; return [states[i], value => { states[i] = value; }]; },
      useRef(initial) { const i = ri++; return refs[i] || (refs[i] = { current: initial }); },
      useEffect(callback) { if (!mounted) effects.push(callback); } };
    delete require.cache[modulePath]; const { SimilarityMatches } = require(modulePath);
    global.fetch = (url, options) => new Promise((resolve, reject) => requests.push({ url, options, resolve, reject }));
    const metadata = { indexId: 'index', registrationId: 'registration', bindingId: 'binding',
      endpoint: '/api/search', requestContext: { registration_key: 'current' } };
    let cleanups;
    const render = () => { si = ri = 0; const tree = SimilarityMatches({ metadata, styles: {} });
      if (!mounted) { mounted = true; cleanups = effects.map(effect => effect()); } return tree; };
    const submit = question => {
      nodes(render(), n => n.type === 'input')[0].props.onChange({ target: { value: question } });
      nodes(render(), n => n.type === 'form')[0].props.onSubmit({ preventDefault() {} });
      return requests.splice(0);
    };
    const old = submit('old question'), current = submit('new question');
    assert(old.every(request => request.options.signal.aborted));
    old.forEach(request => request.reject(Error('late failure'))); await tick();
    assert.equal(nodes(render(), n => n.props.role === 'alert').length, 0);
    for (const request of current) {
      const params = new URL(request.url, 'http://local').searchParams;
      assert.equal(params.get('registration_key'), 'current'); assert.equal(params.get('index'), 'index');
      assert.equal(params.get('mode'), 'similar');
      request.resolve({ ok: true, text: async () => JSON.stringify({ index_id: 'index', registration_id: 'registration',
        binding_id: 'binding', package_id: 'package', query: 'new question', kind: params.get('kind'), results: [],
        next_cursor: params.get('kind') === 'BACKGROUND_PASSAGE' ? 'cursor-1' : null }) });
    }
    await tick();
    assert.deepEqual(nodes(render(), n => n.type === 'h3').map(n => n.children.join()), ['Saved facts', 'Background passages']);
    nodes(render(), n => n.type === 'button' && n.children.join() === 'More related passages')[0].props.onClick();
    const page = requests.shift();
    assert.equal(new URL(page.url, 'http://local').searchParams.get('cursor'), 'cursor-1');
    page.resolve({ ok: true, text: async () => JSON.stringify({ index_id: 'index', registration_id: 'registration',
      binding_id: 'binding', package_id: 'package', query: 'new question', kind: 'BACKGROUND_PASSAGE',
      results: [{ id: 'passage', source_indices: [4], text: 'Source text' }], next_cursor: null }) });
    await tick();
    assert.equal(nodes(render(), n => n.type === 'blockquote')[0].children.join(), 'Source text');
    assert.equal(nodes(render(), n => n.type === 'button' && n.children.join() === 'More related passages').length, 0);
    const late = submit('afterwards'); cleanups.forEach(cleanup => cleanup?.());
    assert(late.every(request => request.options.signal.aborted));
    late.forEach(request => request.reject(Error('after unmount'))); await tick();
  } finally {
    require.cache[reactPath].exports = priorReact;
    if (priorModule) require.cache[modulePath] = priorModule; else delete require.cache[modulePath];
    global.fetch = priorFetch;
  }
});
