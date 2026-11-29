// WP-V5-018c-front-door/019 — saved queries (scope item 2, client half): a
// localStorage list of previously-run compiled queries. No DB writes (BINDING
// per the packet's env/safety section — this packet writes nothing to the
// DB), client-side only, exactly the PM `saved_queries` pattern's UX without
// its schema (the IR itself already round-trips through the URL — see
// lib/storylines/ir-url.js — so localStorage only needs to remember which
// links to show, not re-derive them).

import { useEffect, useState } from 'react';

const STORAGE_KEY = 'mtx-storylines-saved-queries';
const MAX_SAVED = 25;

function loadSaved() {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

function persist(list) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, MAX_SAVED)));
  } catch (err) {
    // localStorage unavailable (private mode, quota) — the save button
    // simply does not persist; nothing crashes.
  }
}

export default function SavedQueries({ currentQuestion, currentUrl }) {
  const [saved, setSaved] = useState([]);

  useEffect(() => {
    setSaved(loadSaved());
  }, []);

  function save() {
    if (!currentUrl) return;
    const entry = { question: currentQuestion || currentUrl, url: currentUrl, savedAt: new Date().toISOString() };
    const next = [entry, ...saved.filter((s) => s.url !== currentUrl)];
    setSaved(next);
    persist(next);
  }

  function remove(url) {
    const next = saved.filter((s) => s.url !== url);
    setSaved(next);
    persist(next);
  }

  // Nothing renders until there is something to render: an empty "no saved
  // queries yet" line under every search was pure furniture.
  if (!currentUrl && !saved.length) return null;

  return (
    <section className="mtx-saved-queries" data-testid="saved-queries" style={{ marginTop: 10 }}>
      {currentUrl ? (
        <button type="button" className="brf-seetext brf-seetext-quiet" onClick={save} data-testid="save-query-button">
          Save this question
        </button>
      ) : null}
      {saved.length ? (
        <ul className="mtx-saved-queries-list" style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {saved.map((s) => (
            <li key={s.url} className="mtx-saved-queries-item">
              <a className="brf-suggest" href={s.url}>{s.question}</a>
              <button
                type="button"
                className="brf-seetext brf-seetext-quiet"
                style={{ marginLeft: 6 }}
                onClick={() => remove(s.url)}
                aria-label={`Remove saved question: ${s.question}`}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
