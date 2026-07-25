// WP-V5-018c-front-door/019 — the question input. A plain GET form: no
// client fetch, no client-side compile — submitting navigates to
// /storylines?nl=... and getServerSideProps does the compile+execute
// server-side (matches the deal page's "speed is a feature" posture; this is
// the one piece of the page that needs zero JS to function at all).

export default function QuestionForm({ defaultValue = '' }) {
  return (
    <form className="mtx-question-form" method="get" action="/storylines" data-testid="question-form">
      <input
        type="text"
        name="nl"
        defaultValue={defaultValue}
        placeholder="How do people phrase turning down exclusivity?"
        className="mtx-question-input"
        autoComplete="off"
      />
      <button type="submit" className="mtx-question-submit">
        ask
      </button>
    </form>
  );
}
