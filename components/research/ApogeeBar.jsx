import Link from 'next/link';
export default function ApogeeBar({ dealId = 'd13' }) {
  const items = [
    {key: 'index', href: '/research/seed', label: 'Index'},
    {key: 'deal', href: '/research/seed?deal=' + encodeURIComponent(dealId), label: 'Deal'},
    {key: 'compare', href: '/research/compare', label: 'Compare'},
  ];
  return (
    <header className="pwbar" data-testid="pw-bar">
      <Link href="/research/seed" className="pwbar-brand" aria-label="Corpus. Paul, Weiss.">
        Corpus <span>Precedent intelligence</span>
      </Link>
      <nav aria-label="Sections">
        {items.map((item) => (
          <Link
            key={item.key}
            href={item.href}
            className="pwbar-link"
            aria-current={'index' === item.key ? 'page' : undefined}
            data-active={'index' === item.key ? 'true' : 'false'}
          >
            {item.label}
          </Link>
        ))}
      </nav>
      {/* Scoped to this bar; the Link anchors are Next components, so their
          classes are reached through :global() under the bar's own class.
          Below 680px the bar keeps its 58px: the nav scrolls sideways on
          one line and the reviewer switcher sits at the right. */}
      <style jsx>{`
        .pwbar { position: sticky; top: 0; z-index: 20; height: 58px; background: var(--navy, #03203d); color: #fff; display: flex; align-items: center; gap: 18px; padding: 0 max(16px, env(safe-area-inset-left, 0px)); font-family: var(--sans, 'Inter Tight', Arial, sans-serif); }
        .pwbar :global(.pwbar-brand) { flex: 0 0 auto; font-weight: 800; font-size: 17px; letter-spacing: -.03em; color: #fff; text-decoration: none; white-space: nowrap; }
        .pwbar :global(.pwbar-brand) span { font-weight: 500; color: var(--mist, #b9c8da); margin-left: 8px; }
        nav { margin-left: auto; display: flex; flex-wrap: nowrap; gap: 6px; align-items: center; min-width: 0; overflow-x: auto; scrollbar-width: none; }
        nav::-webkit-scrollbar { display: none; }
        .pwbar :global(.pwbar-link) { flex: 0 0 auto; color: #fff; text-decoration: none; font: 600 12px var(--sans, 'Inter Tight', Arial, sans-serif); letter-spacing: .04em; padding: 8px 12px; border: 1px solid rgba(185, 200, 218, .45); border-radius: 999px; white-space: nowrap; }
        .pwbar :global(.pwbar-link[data-active='true']) { background: #fff; color: var(--navy, #03203d); }
        .pwbar-reviewer { flex: 0 0 auto; display: flex; align-items: center; gap: 6px; color: #B9C8DA; font: 500 10px var(--sans, 'Inter Tight', Arial, sans-serif); white-space: nowrap; }
        .pwbar-reviewer select { max-width: 190px; border: 1px solid rgba(185, 200, 218, .45); border-radius: 999px; background: transparent; color: #fff; padding: 5px 8px; font: 600 10px var(--sans, 'Inter Tight', Arial, sans-serif); }
        .pwbar-reviewer option { color: #03203d; background: #fff; }
        @media (max-width: 900px) { .pwbar-reviewer span { display: none; } .pwbar-reviewer select { max-width: 150px; } }
        @media (max-width: 680px) {
          .pwbar { gap: 8px; padding: 0 12px; }
          .pwbar :global(.pwbar-brand) { font-size: 15px; }
          .pwbar :global(.pwbar-brand) span { display: none; }
          nav { flex: 1 1 auto; margin-left: 0; gap: 5px; }
          .pwbar :global(.pwbar-link) { padding: 6px 9px; font-size: 10.5px; }
          .pwbar-reviewer { margin-left: auto; }
          .pwbar-reviewer select { max-width: 96px; padding: 5px 6px; }
        }
      `}</style>
    </header>
  );
}
