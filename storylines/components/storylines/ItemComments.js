'use strict';

const React = require('react');
const h = React.createElement;

function mergeComments(current, incoming) {
  const merged = new Map(current.map(comment => [comment.comment_id, comment]));
  for (const comment of incoming) merged.set(comment.comment_id, comment);
  return [...merged.values()].sort((a, b) => a.created_at.localeCompare(b.created_at)
    || a.comment_id.localeCompare(b.comment_id));
}

function ItemComments({ occurrenceId, loadComments, saveComment, styles,
  controlledOpen, hideButton = false, deferInitialRead = false }) {
  const [open, setOpen] = React.useState(controlledOpen === true);
  const [loaded, setLoaded] = React.useState(false);
  const [comments, setComments] = React.useState([]);
  const [next, setNext] = React.useState(null);
  const [text, setText] = React.useState('');
  const [busy, setBusy] = React.useState('');
  const [readError, setReadError] = React.useState('');
  const [saveError, setSaveError] = React.useState('');
  const [saved, setSaved] = React.useState(false);
  const [pending, setPending] = React.useState(null);
  const inFlight = React.useRef(false);
  const panelId = `item-comments-${occurrenceId.split(':').at(-1)}`;

  async function read(after = null) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy('read'); setReadError('');
    try {
      const page = await loadComments({ occurrenceId, after });
      setComments(current => mergeComments(current, page.comments));
      setNext(page.next_cursor); setLoaded(true);
    } catch { setReadError('Comments could not be loaded. Retry to read them.'); }
    finally { inFlight.current = false; setBusy(''); }
  }

  function toggle() {
    setOpen(value => !value);
    if (!open && !loaded) void read();
  }

  React.useEffect(() => {
    if (controlledOpen === undefined) return;
    setOpen(controlledOpen);
    if (controlledOpen && !loaded && !deferInitialRead) void read();
  }, [controlledOpen, deferInitialRead]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(event) {
    event.preventDefault();
    if (inFlight.current || (!pending && !text.trim())) return;
    inFlight.current = true; setBusy('save'); setSaveError(''); setSaved(false);
    try {
      const request = pending || { commentRequestId: globalThis.crypto.randomUUID(),
        text: text.trim() };
      setPending(request);
      const result = await saveComment({ occurrenceId, ...request });
      setComments(current => mergeComments(current, [result.comment]));
      setText(''); setPending(null); setSaved(true);
    } catch {
      setSaveError('Save was not confirmed. Your text is kept here. Retry the same comment to avoid a duplicate.');
    } finally { inFlight.current = false; setBusy(''); }
  }

  return h('div', { className: styles.itemComments },
    !hideButton && h('button', { type: 'button', className: styles.accountTextButton,
      'aria-expanded': open, 'aria-controls': panelId, onClick: toggle },
    comments.length ? `Comments (${comments.length}${next || !loaded ? '+' : ''})` : 'Comments'),
    h('section', { id: panelId, hidden: !open, className: styles.itemCommentPanel,
      'aria-label': 'Comments for this item' },
    h('p', { className: styles.accountNote },
      'Notes on this saved item. Comments do not accept, reject or change the facts.'),
    h('ol', { className: styles.itemCommentList }, comments.map(comment => h('li', {
      key: comment.comment_id },
    h('p', { className: styles.itemCommentText }, comment.text),
    h('time', { dateTime: comment.created_at }, new Intl.DateTimeFormat('en-GB', {
      dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/New_York'
    }).format(new Date(comment.created_at)) + ' New York time')))),
    loaded && !comments.length && h('p', { className: styles.accountNote }, 'No comments yet.'),
    busy === 'read' && h('p', { role: 'status', className: styles.accountNote }, 'Loading comments…'),
    readError && h('p', { role: 'alert', className: styles.accountInlineError }, readError),
    !loaded && !readError && busy !== 'read' && h('button', { type: 'button',
      className: styles.accountDetailButton, onClick: () => read(null) }, 'Load saved comments'),
    (readError || next) && h('button', { type: 'button', className: styles.accountDetailButton,
      disabled: Boolean(busy), onClick: () => read(loaded ? next : null) },
    readError ? 'Retry loading comments' : 'Load more comments'),
    h('form', { onSubmit: submit },
      h('label', { htmlFor: `${panelId}-text`, className: styles.itemCommentLabel }, 'Add a comment'),
      h('textarea', { id: `${panelId}-text`, value: text, rows: 3, maxLength: 5000,
        disabled: Boolean(busy) || Boolean(pending), className: styles.itemCommentInput,
        placeholder: 'What should we change or check?',
        onChange: event => { setText(event.target.value); setSaved(false); } }),
      h('button', { type: 'submit', className: styles.accountDetailButton,
        disabled: Boolean(busy) || (!pending && !text.trim()) },
      busy === 'save' ? 'Saving comment…' : pending ? 'Retry saving comment' : 'Save comment'),
      saveError && h('p', { role: 'alert', className: styles.accountInlineError }, saveError),
      saved && h('p', { role: 'status', className: styles.accountNote }, 'Comment saved.'))));
}

module.exports = { ItemComments, mergeComments };
