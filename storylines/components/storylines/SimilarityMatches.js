'use strict';
const React = require('react');
const h = React.createElement;

function SimilarityMatches({ metadata, styles: s }) {
  const [question, setQuestion] = React.useState('');
  const [result, setResult] = React.useState(null);
  const [error, setError] = React.useState(null);
  const [loading, setLoading] = React.useState(false);
  const [moreLoading, setMoreLoading] = React.useState(false);
  const generation = React.useRef(0), pending = React.useRef(null);
  React.useEffect(() => {
    generation.current++; pending.current?.abort();
    setResult(null); setError(null); setLoading(false); setMoreLoading(false);
    return () => { generation.current++; pending.current?.abort(); };
  }, [metadata.indexId, metadata.bindingId]);
  async function search() {
    const turn = ++generation.current;
    pending.current?.abort();
    const controller = new AbortController(); pending.current = controller;
    setLoading(true); setError(null); setResult(null); setMoreLoading(false);
    const submitted = question.trim();
    try {
      const load = async kind => {
        const params = new URLSearchParams({ ...metadata.requestContext, index: metadata.indexId,
          mode: 'similar', q: submitted, kind, limit: '10' });
        const response = await fetch(`${metadata.endpoint}?${params}`, {
          signal: controller.signal, credentials: 'same-origin', cache: 'no-store' });
        const text = await response.text();
        if (new TextEncoder().encode(text).length > 250000) throw Error('The response exceeds the display limit.');
        const value = JSON.parse(text);
        if (!response.ok) throw Error(value.error || 'Related wording could not be loaded.');
        if (value.index_id !== metadata.indexId || value.registration_id !== metadata.registrationId
          || value.binding_id !== metadata.bindingId || value.query !== submitted || value.kind !== kind) {
          throw Error('The search version changed. Reload the page.');
        }
        return value;
      };
      const [facts, passages] = await Promise.all([load('SAVED_FACT'), load('BACKGROUND_PASSAGE')]);
      if (turn === generation.current) setResult({ question: submitted, facts, passages });
    } catch (cause) {
      if (turn === generation.current && cause.name !== 'AbortError') setError(cause.message);
    } finally { if (turn === generation.current) setLoading(false); }
  }
  async function more(key) {
    if (moreLoading || !result?.[key]?.next_cursor) return;
    const turn = generation.current, submitted = result.question;
    const kind = key === 'facts' ? 'SAVED_FACT' : 'BACKGROUND_PASSAGE';
    const controller = pending.current;
    setMoreLoading(true); setError(null);
    try {
      const params = new URLSearchParams({ ...metadata.requestContext, index: metadata.indexId,
        mode: 'similar', q: submitted, kind, limit: '10', cursor: result[key].next_cursor });
      const response = await fetch(`${metadata.endpoint}?${params}`, {
        signal: controller.signal, credentials: 'same-origin', cache: 'no-store' });
      const text = await response.text();
      if (new TextEncoder().encode(text).length > 250000) throw Error('The response exceeds the display limit.');
      const value = JSON.parse(text);
      if (!response.ok) throw Error(value.error || 'Related wording could not be loaded.');
      if (value.index_id !== metadata.indexId || value.registration_id !== metadata.registrationId
        || value.binding_id !== metadata.bindingId || value.query !== submitted || value.kind !== kind
        || value.package_id !== result[key].package_id) throw Error('The search version changed. Reload the page.');
      if (turn === generation.current) setResult({ ...result,
        [key]: { ...value, results: [...result[key].results, ...value.results] } });
    } catch (cause) {
      if (turn === generation.current && cause.name !== 'AbortError') setError(cause.message);
    } finally { if (turn === generation.current) setMoreLoading(false); }
  }
  return h('section', { className: s.results }, h('h2', null, 'Find related wording'),
    h('p', { className: s.notice }, 'Find possible matches even when different words are used. Results are not checked answers or a complete list.'),
    h('form', { onSubmit: event => { event.preventDefault(); search(); } },
      h('label', null, 'Question or phrase', h('input', { value: question, minLength: 3, maxLength: 512,
        required: true, onChange: event => setQuestion(event.target.value) })),
      h('button', { type: 'submit', disabled: loading }, loading ? 'Searching…' : 'Find related wording')),
    error && h('p', { role: 'alert' }, error),
    result && h(React.Fragment, null, h('p', null, result.question),
      h('h3', null, 'Saved facts'), result.facts.results.map(row => h('article', { key: row.id, className: s.result },
        h('p', null, row.text), row.preview_link && h('a', { href: row.preview_link }, 'Open event'),
        h('details', null, h('summary', null, 'Source'), row.evidence.map((source, i) => h('blockquote', { key: i }, source.quotation))))),
      result.facts.next_cursor && h('button', { type: 'button', disabled: moreLoading, onClick: () => more('facts') }, 'More related facts'),
      h('h3', null, 'Background passages'), result.passages.results.map(row => h('details', { key: row.id, className: s.passage },
        h('summary', null, `Background passage ${row.source_indices[0] + 1}`), h('blockquote', null, row.text))),
      result.passages.next_cursor && h('button', { type: 'button', disabled: moreLoading, onClick: () => more('passages') }, 'More related passages')));
}
module.exports = { SimilarityMatches };
