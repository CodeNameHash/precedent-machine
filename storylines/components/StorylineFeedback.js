// WP7 storyline feedback: partner verdict on a fired storyline, written to
// storyline_feedback. Verdicts per WP1 schema: correct | wrong | partial | boring.

import { useState } from 'react';

const VERDICTS = ['correct', 'wrong', 'partial', 'boring'];

export default function StorylineFeedback({ storylineId }) {
  const [state, setState] = useState('idle');
  const [verdict, setVerdict] = useState(null);

  async function submit(v) {
    setState('saving');
    setVerdict(v);
    try {
      const res = await fetch('/api/storylines/legacy/storyline-feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ storyline_id: storylineId, verdict: v }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
      setState('done');
    } catch (err) {
      setState('error');
    }
  }

  if (state === 'done') return <span className="sfb-done">feedback: {verdict}</span>;
  if (state === 'error') return <span className="unv-flag">feedback failed</span>;
  return (
    <span className="sfb">
      {VERDICTS.map((v) => (
        <button key={v} type="button" disabled={state === 'saving'} onClick={() => submit(v)} title={`Mark this storyline ${v}`}>
          {v}
        </button>
      ))}
    </span>
  );
}
