// WP-V5-017 (step 15) — the shell's empty-state design. IV.5 (binding): "no
// unlabeled prose, no imagined facts" — every empty state on the shell must
// say exactly what is pending, never a generic "no data" or "coming soon".
// `reason` is required precisely to force that discipline at the call site.

export default function EmptyState({ title, reason, detail = null, className = null }) {
  if (!reason) {
    throw new Error('EmptyState: `reason` is required — empty states must name exactly what is pending (IV.5)');
  }
  return (
    <div className={['mtx-empty-state', className].filter(Boolean).join(' ')} data-testid="empty-state">
      <p className="mtx-empty-state-title">{title}</p>
      <p className="mtx-empty-state-reason">{reason}</p>
      {detail ? <p className="mtx-empty-state-detail">{detail}</p> : null}
    </div>
  );
}
