import { useEffect, useMemo, useRef, useState } from 'react';
import { ComponentLayer } from './ComponentLayer';
import { walk, validateFactComponents } from '../../lib/product/fact-components';
import { displaySectionReference } from '../../lib/product/section-reference-display';
import { byteRangesToLayeredParts, partsToLines } from '../../lib/product/section-highlight';
import { hidePageFooters } from '../../lib/product/source-display';

// Ben, 2026-09-14, on the scaled page: "sidebar width now good but font
// size not good". Every width, padding, gap, band height and the page
// title stay; each font size scaled above is raised by 1.3.
// Ben, 2026-09-14, comparing the deployed page with Deal Storylines at the
// same browser zoom ("zoom level is the same"): every dimension was about
// 1.7x the reference, so "please fix relative sizes". Every px below is the
// first reading scaled by 0.58: width 232, eyebrow 7, title 14, labels 7,
// body 9.5.
// The persistent right-hand evidence sidebar behind a table pill (mockup
// approved by Ben 2026-09-12/13): the exact words of the supporting
// component, the clause with those words highlighted and its section
// reference, the full layer tree, the checks the code ran, the review trail
// (decision, edits, comments) and provenance (run generation, schema,
// prompt bundle, model). Not a modal -- a caller renders this in a
// persistent side column (see ProvisionTables.jsx).

// Visual style, Ben, 2026-09-14: "the background summary app lives on deal
// corpus - I want you to completely copy the visual style - including the
// page header." Then, the same day, comparing the result with his Deal
// Storylines app: "also font etc doesn't match the deal storylines page.
// Also their pages are 'cleaner' in style". The sidebar is that app's
// right column: white with a 1px left border, no card, no shadow, the
// page's type (Inter on the provisions page); a 12px uppercase
// letter-spaced grey eyebrow over a 24px semibold near-black title; tabs
// like the content tabs (the active one on a light grey block with a 1px
// border); labels uppercase 12px grey; body 16px near-black; the blue as
// the one accent, for buttons; links near-black, underlined under the
// pointer; badges as small rounded-[2px] tinted chips.
const BADGE = 'inline-flex items-center rounded-full px-[6px] py-[1px] text-[9px] font-ui font-medium uppercase tracking-wide';
const LABEL = 'text-[9px] font-ui font-medium uppercase tracking-[0.08em] text-[#6b6b6b]';
const BODY = 'font-body text-[12.5px] leading-relaxed text-[#1f1f1f]';
const NOTE = 'text-[9.5px] font-ui text-[#6b6b6b]';
const BUTTON = 'rounded-[2px] border border-accent px-[7px] py-[3.5px] text-[9.5px] font-ui font-medium text-accent hover:bg-accent/10 disabled:opacity-40 transition-colors';
const TEXT_LINK = 'text-[9.5px] font-ui text-[#1f1f1f] underline-offset-2 hover:underline';
const DECISION_BADGE = {
  PENDING: 'bg-[#FBF3E2] text-[#6B4A12]', ACCEPTED: 'bg-[#F1F4F8] text-[#03203D]',
  EDITED: 'bg-[#EAF0F6] text-[#0B3D71]', REJECTED: 'bg-[#F1F4F8] text-[#6B7785]', UNRESOLVED: 'bg-[#EAF0F6] text-[#5D7DA3]',
};

const DECISION_WORD = {
  PENDING: 'Needs review', ACCEPTED: 'Accepted', EDITED: 'Edited and accepted', REJECTED: 'Rejected', UNRESOLVED: 'Marked unresolved',
};

function findComponent(components, componentId) {
  for (const [component] of walk(components || [])) {
    if (component.component_id === componentId) return component;
  }
  return null;
}

function ReviewTrail({ reviewItem, onDecision, onComment, onReset, busy }) {
  const decision = reviewItem?.decision || 'PENDING';
  const [commentDraft, setCommentDraft] = useState(reviewItem?.comment || '');
  const [commentOpen, setCommentOpen] = useState(false);
  return <div data-testid="evidence-review-trail">
    <span className={`${BADGE} ${DECISION_BADGE[decision]}`}>{DECISION_WORD[decision] || decision}</span>
    {reviewItem?.reviewed_at ? <p className={`mt-[2.5px] ${NOTE}`}>Decided {new Date(reviewItem.reviewed_at).toLocaleString()}</p> : null}
    {decision === 'EDITED' && reviewItem?.edited_headline ? <p className={`mt-[2.5px] ${NOTE}`}>This fact was edited before it was accepted.</p> : null}
    {reviewItem?.comment ? <p className="mt-[4.5px] rounded-[2px] border border-[#dcdcdc] bg-[#fafafa] p-[7px] text-[10.5px] font-body text-inkMid" data-testid="evidence-saved-comment"><span className="font-ui font-medium text-[#1f1f1f]">Comment:</span> {reviewItem.comment}</p> : null}
    {onDecision && reviewItem ? <div className="mt-[7px] flex flex-wrap items-center gap-[4.5px] text-[9.5px] font-ui" data-testid="evidence-decision-controls">
      <button type="button" disabled={busy} onClick={() => onDecision(reviewItem.item_id, 'ACCEPTED')} className={BUTTON}>Accept</button>
      <button type="button" disabled={busy} onClick={() => onDecision(reviewItem.item_id, 'REJECTED')} className={BUTTON}>Reject</button>
      {decision !== 'PENDING' && onReset ? <button type="button" disabled={busy} onClick={() => onReset(reviewItem.item_id)} className="rounded-[2px] border border-[#dcdcdc] px-[7px] py-[3.5px] text-[9.5px] font-ui text-inkMid hover:text-[#1f1f1f] disabled:opacity-40 transition-colors">Revert to pending</button> : null}
      {onComment ? (commentOpen ? <span className="flex basis-full flex-wrap items-center gap-[4.5px]">
        <textarea aria-label="Comment" value={commentDraft} onChange={(event) => setCommentDraft(event.target.value)} rows={2} className="w-full rounded-[2px] border border-[#dcdcdc] px-[7px] py-[4.5px] text-[10.5px] font-ui focus:outline-none focus:ring-1 focus:ring-accent" />
        <button type="button" disabled={busy} onClick={() => { onComment(reviewItem.item_id, commentDraft); setCommentOpen(false); }} className="rounded-[2px] bg-accent px-[7px] py-[3.5px] text-[9.5px] font-ui font-medium text-white hover:bg-accent/90 disabled:opacity-40">Save comment</button>
        <button type="button" onClick={() => setCommentOpen(false)} className={TEXT_LINK}>Cancel</button>
      </span> : <button type="button" onClick={() => setCommentOpen(true)} className={TEXT_LINK}>{reviewItem.comment ? 'Edit comment' : 'Add comment'}</button>) : null}
    </div> : null}
  </div>;
}

// Ben, 2026-09-14, on the MAE (aggregate) cell of the representations
// table: "for the definition, take out of table but when you click the MAE
// box and the side bar opens, there is a fixed visual element at the bottom
// of the side bar that has the MAE definition summary which you can click
// through to get the full definition". Pinned to the sidebar's foot (the
// aside is the scroll pane, so sticky bottom-0 as its last child keeps it in
// view while the evidence scrolls): the linked section's title, the
// party, one summary line per definition prong (at most three, then "…"),
// and "Full definition", which jumps to the section's anchor and opens the
// definition fact in this sidebar.
function LinkedDefinition({ definition, onOpen }) {
  return <div className="sticky bottom-0 border-t border-[#dcdcdc] bg-white px-[14px] py-[9.5px]" data-testid="linked-definition" data-section={definition.section_key}>
    <p className={LABEL}>{definition.title}{definition.party && definition.exact ? <span className="ml-[2.5px] font-normal normal-case tracking-normal text-inkFaint">· {definition.party}</span> : null}</p>
    {definition.lines.length
      ? <ul className="mt-[2.5px] space-y-[1px]" data-testid="linked-definition-summary">{definition.lines.map((line, index) => <li key={index} className={`truncate ${BODY}`} title={line}>{line}</li>)}</ul>
      : <p className={`mt-[2.5px] ${NOTE}`} data-testid="linked-definition-summary">No definition of that party's Material Adverse Effect among the facts.</p>}
    {definition.fact_id
      ? <a href={`#provision-section-${definition.section_key}`} onClick={() => { if (onOpen) onOpen(definition); }} className={`mt-[4.5px] inline-block ${BUTTON}`} data-testid="full-definition">Full definition</a>
      : null}
  </div>;
}

// Package 2: "How this compares" above the Interpretation Tree. The rows are
// the distribution of the selected cell over the reference set; the selected
// deal's own reading is marked, and every other deal links to its preview.
// The denominator is answering deals, and not-stated is never a "No".
const defaultMarketDealHref = (runId) => `/review/product/${runId}/provisions`;

function MarketComparison({ market, dealHref = defaultMarketDealHref }) {
  const entries = Array.isArray(market?.entries) ? market.entries : [];
  const total = Number(market?.total || 0);
  return (
    <section data-testid="evidence-market" className="border-b border-[#DCE3E1] pb-[14px]">
      <p className="text-[10.5px] font-ui font-medium uppercase tracking-[0.12em] text-[#6B7785]">How this compares</p>
      <p className="mt-[3px] font-ui text-[12.5px] font-medium leading-snug text-[#33475E]">
        {market?.label || 'This reading'}<span className="ml-[5px] font-normal text-[#6B7785]">· {total} deal{total === 1 ? '' : 's'} answer this cell</span>
      </p>
      {entries.length === 0 ? <p className={`mt-[7px] ${NOTE}`}>No other deal answers this cell.</p> : (
        <ul className="mt-[8px] space-y-[9px]" data-testid="evidence-market-entries">
          {entries.map((entry) => (
            <li key={entry.code || entry.label} data-testid="evidence-market-entry" data-self={entry.self || undefined}>
              <div className="flex flex-wrap items-baseline justify-between gap-[6px]">
                <span className={`font-ui text-[12.5px] leading-snug ${entry.self ? 'font-semibold text-[#03203D]' : 'text-[#33475E]'}`}>{entry.label}</span>
                <span className="font-ui text-[10.5px] tabular-nums text-[#6B7785]">{entry.count} of {total}</span>
              </div>
              <div className="mt-[3px] h-[3px] w-full bg-[#ECF0EF]" role="img" aria-label={`${entry.label} ${entry.count} of ${total}`}>
                <div className="h-[3px] bg-[#03203D]" style={{ width: `${total ? Math.max(2, Math.round((entry.count / total) * 100)) : 0}%` }} />
              </div>
              {entry.self ? <p className="mt-[2px] text-[9.5px] font-ui text-[#6B7785]">This deal</p> : null}
              {entry.run_ids?.length ? (
                <p className="mt-[2px] flex flex-wrap gap-x-[7px] gap-y-[1px]">
                  {entry.run_ids.map((runId) => (
                    <a key={runId} href={dealHref(runId)} className={`${TEXT_LINK} mr-[7px]`} data-testid="evidence-market-deal">{market.runs?.[runId] || runId}</a>
                  ))}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <p className={`mt-[7px] ${NOTE}`}>Counts are deals that answer this cell; a deal that does not is not a “No”.</p>
    </section>
  );
}

export default function EvidenceSidebar({
  fact, componentId = null, componentIds = null, reviewItem = null, provenance = null, sectionText = null,
  onDecision = null, onComment = null, onReset = null, onClose = null, busy = false,
  linkedDefinition = null, onOpenDefinition = null, initialTreeOpen = true,
  market = null, onFeedback = null,
  // The research agreement page: a link from the cited words to their place
  // in the agreement, opening on the Source text tab, and where a compared
  // deal links to.
  sourceHref = null, initialSourceTab = false, marketDealHref = undefined,
}) {
  if (!fact) return null;
  // A coded cell may rest on several components read together (a merger
  // form on the merging party, the "with and into" operation, the party
  // merged into and the survivor; Ben, 2026-09-13: "it's actually the
  // combined fact ... that makes it a reverse triangular"). Every cited
  // component is the basis: all are quoted, marked in the clause and lit in
  // the tree.
  const citedIds = Array.isArray(componentIds) && componentIds.length ? componentIds : (componentId ? [componentId] : []);
  const components = citedIds.map((id) => findComponent(fact.components, id)).filter(Boolean);
  const component = components[0] || null;
  const highlightRanges = useMemo(() => components
    .filter((item) => Number.isSafeInteger(item.start_byte) && Number.isSafeInteger(item.end_byte))
    .map((item) => ({ start_byte: item.start_byte, end_byte: item.end_byte }))
    .sort((left, right) => left.start_byte - right.start_byte), [components]);
  // The whole fact (its own words, first to last byte) is marked lightly
  // and the cited words strongly, so a qualifier reads inside its
  // representation. A row opened without a cited component shows the
  // fact's extent alone.
  const factExtent = useMemo(() => {
    const own = [...walk(fact.components || [])].map(([item]) => item)
      .filter((item) => (item.origin === 'OWN' || !item.origin) && Number.isSafeInteger(item.start_byte) && Number.isSafeInteger(item.end_byte));
    if (!own.length) return [];
    return [{ start_byte: Math.min(...own.map((item) => item.start_byte)), end_byte: Math.max(...own.map((item) => item.end_byte)) }];
  }, [fact]);
  const clauseParts = useMemo(() => {
    if (!sectionText || !Number.isSafeInteger(sectionText.start_byte) || (highlightRanges.length === 0 && factExtent.length === 0)) return null;
    return byteRangesToLayeredParts(sectionText.exact_text, sectionText.start_byte, highlightRanges, factExtent);
  }, [sectionText, highlightRanges, factExtent]);
  // One block per line of the section, lettered limbs indented by depth
  // (section-highlight partsToLines); the marks ride inside the lines.
  const clauseLines = useMemo(() => (clauseParts ? partsToLines(clauseParts) : []), [clauseParts]);
  // Ben, 2026-09-14, on clicking Cash plus CVR: "the side bar focuses to
  // the clause itself but I would prefer: the sidebar to show first the
  // interpretation tree with the clause x-ref added and then a 'jump to
  // text' button that then jumps down to the actual language". A
  // selection opens the panel at its top (the tree first, with the
  // section reference and the Jump to text control beneath it); the
  // marked words are centred in the pane only when that control is used
  // (the 2026-09-13 centring, "make the qualifier middle of the view pane
  // on the side bar", now behind the button).
  const asideRef = useRef(null);
  const markRef = useRef(null);
  useEffect(() => {
    const aside = asideRef.current;
    if (!aside) return;
    if (typeof aside.scrollTo === 'function') aside.scrollTo({ top: 0 });
    else aside.scrollTop = 0;
  }, [fact, citedIds.join(',')]);
  const checks = useMemo(() => validateFactComponents(fact), [fact]);
  const [treeOpen, setTreeOpen] = useState(!!initialTreeOpen);
  const ownComponents = useMemo(() => (fact.components || []).filter((item) => item && (item.origin === 'OWN' || !item.origin)), [fact]);

  // Sticky: the sidebar's top follows the viewport, so a pill clicked half-way
  // down a long page opens its evidence beside it, not at the page top (Ben,
  // 2026-09-13). Its own contents scroll when they exceed the viewport.
  // Deal Storylines / Corpus panel (Ben, 2026-09-13): a white column with
  // the section reference as eyebrow, the headline as a large title, an X
  // to close, and three tabs. Detail holds the words, the clause and the
  // tree; Source the checks and provenance; Comments the review trail.
  // Ben, 2026-09-14, with a screenshot of the Deal Storylines event panel:
  // "I prefer this side bar behavior from corpus". That panel is a fixed
  // right-hand column of the viewport (the page scrolls under it, the
  // panel scrolls on its own), its header an eyebrow, a large title and an
  // X, its tabs plain words with the active one underlined in the accent,
  // its detail a run of bold-headed sections ("Agreement provisions",
  // "What followed") of body sentences each followed by a small "Source"
  // chip, rules between the sections, and a closed "Supporting record
  // detail" disclosure at the foot. Here: the Provision section (the
  // summary and the cited words, each with a Source chip that turns to
  // the clause), the Interpretation Tree, the Clause, and the checks and
  // provenance behind the disclosure; the selected row in the tables is
  // outlined in the accent as the selected event card is.
  const recordDetail = <RecordDetailBlocks checks={checks} provenance={provenance} />;
  const [tab, setTab] = useState(initialSourceTab ? 'source' : 'detail');
  // On the Source text tab, bring the first marked words into view.
  useEffect(() => {
    if (tab !== 'source') return undefined;
    let active = true;
    const reveal = () => {
      const panel = asideRef.current;
      if (!active || !panel) return;
      const clause = panel.querySelector('[data-testid="evidence-source-clause"]');
      const mark = clause?.querySelector('mark[data-level="strong"]') || clause?.querySelector('mark');
      if (!mark) return;
      const top = panel.querySelector('[data-testid="evidence-header"]').getBoundingClientRect().bottom;
      const bottom = panel.getBoundingClientRect().bottom;
      const rect = mark.getBoundingClientRect();
      if (rect.top < top || rect.top >= bottom - 12) {
        panel.scrollTop += rect.top - top - (bottom - top) / 3;
      }
    };
    const frame = requestAnimationFrame(reveal);
    document.fonts?.ready.then(reveal);
    return () => { active = false; cancelAnimationFrame(frame); };
  }, [tab, fact, componentId]);
  const tabButton = (key, label, testId) => (
    <button type="button" onClick={() => setTab(key)} data-testid={testId} aria-selected={tab === key} role="tab"
      className={`-mb-px border-b-2 px-[2px] pb-[7px] text-[12px] font-ui leading-none transition-colors ${tab === key ? 'border-accent text-[#1f1f1f]' : 'border-transparent text-[#6b6b6b] hover:text-[#1f1f1f]'}`}>{label}</button>
  );
  const HEADING = 'font-sans text-[13px] font-semibold leading-tight text-[#1f1f1f]';
  const LIMB_INDENT = { 1: 'pl-[14px]', 2: 'pl-[28px]', 3: 'pl-[42px]' };
  const SOURCE_CHIP = 'ml-[4.5px] inline-flex items-center rounded-[2px] border border-[#dcdcdc] bg-[#fafafa] px-[5px] py-[1px] align-middle text-[9px] font-ui leading-[14px] text-[#555555] hover:bg-[#f3f3f3]';
  const toSource = () => {
    const aside = asideRef.current;
    const mark = markRef.current;
    if (!aside || !mark) return;
    const target = mark.offsetTop - aside.clientHeight / 2 + mark.offsetHeight / 2;
    if (typeof aside.scrollTo === 'function') aside.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
    else aside.scrollTop = Math.max(0, target);
  };
  const sourceChip = (key) => (clauseParts ? <button key={key} type="button" onClick={toSource} className={SOURCE_CHIP} data-testid="evidence-source-chip">Source</button> : null);
  return <aside ref={asideRef} className="fixed bottom-0 right-0 top-0 z-40 w-full overflow-y-auto overscroll-contain border-l border-[#B9C8DA] bg-white text-[12.5px] text-[#1f1f1f] shadow-[-8px_0_24px_rgba(3,32,61,0.08)] lg:top-[var(--pw-masthead-height,0px)] lg:z-[25] lg:w-[406px]" data-testid="evidence-sidebar" aria-label="Evidence">
    {/* The header (eyebrow, title, tabs) stays at the top of the panel while
        its body scrolls to the marked words, as the Storylines panel's does. */}
    <div className="sticky top-0 z-10 bg-white px-[18.5px] pt-[18.5px]" data-testid="evidence-header">
      <div className="flex items-start justify-between gap-[7px]">
        <div className="min-w-0">
          {fact.section_reference ? <p className="text-[10px] font-ui tracking-[0.02em] text-[#6b6b6b]" data-testid="evidence-eyebrow">{displaySectionReference(fact.section_reference)}</p> : null}
          <p className="mt-[7px] font-sans text-[21px] font-semibold leading-tight tracking-tight text-[#1f1f1f]">{fact.headline?.label || 'Evidence'}</p>
        </div>
        <div className="flex items-center gap-[8px]">
          {onFeedback ? <button type="button" onClick={onFeedback} data-testid="evidence-feedback" className="rounded-full border border-[#B9C8DA] px-[9px] py-[3px] font-ui text-[9px] font-semibold uppercase tracking-[0.08em] text-[#0B3D71] hover:bg-[#EAF0F6]">Feedback</button> : null}
          {onClose ? <button type="button" onClick={onClose} aria-label="Close evidence" className="text-[21px] leading-none text-[#6b6b6b] hover:text-[#1f1f1f]">×</button> : null}
        </div>
      </div>
      <div className="mt-[14px] flex gap-[16px] border-b border-[#ececec]" role="tablist" data-testid="evidence-tabs">
        {tabButton('detail', 'Detail', 'evidence-tab-detail')}
        {tabButton('source', 'Source text', 'evidence-tab-source')}
        {tabButton('comments', 'Comments', 'evidence-tab-comments')}
      </div>
    </div>
    <div className="divide-y divide-[#ececec] px-[18.5px] [&>*]:py-[14px]">
    {tab !== 'detail' ? null : <>
    {market ? <MarketComparison market={market} dealHref={marketDealHref} /> : null}
    <section data-testid="evidence-layers">
      {/* Ben, 2026-09-14: "in right hand side bar - hide detail under the
          full layer tree as the default. Also call it Interpretation Tree
          and also why do we show the greyed out text and the rest? Can't we
          just do the bit in highlight and below?" and then "In sidebar I'd
          put interpretation tree above the clause and have the top level
          interpretation tree items shown." The tree sits above the clause,
          open to its top-level items with each item's detail closed, and
          shows the fact's own components only (the inherited chapeau and
          the representing words that precede them are context, not this
          fact). */}
      <button type="button" onClick={() => setTreeOpen((current) => !current)} aria-expanded={treeOpen} className={`${HEADING} flex w-full items-center justify-between text-left`} data-testid="interpretation-tree-toggle">
        <span>Interpretation Tree</span>
        <span className={`${NOTE} font-normal`}>{treeOpen ? 'hide' : 'show'}</span>
      </button>
      {treeOpen ? <div className="mt-[7px]"><ComponentLayer components={ownComponents} initiallyExpanded={false} selectedComponentId={componentId} selectedComponentIds={citedIds} /></div> : null}
      <p className="mt-[9.5px] flex flex-wrap items-center gap-[7px]" data-testid="evidence-clause-reference">
        {fact.section_reference ? <span className={NOTE}>{displaySectionReference(fact.section_reference)}</span> : null}
        {clauseParts ? <button type="button" onClick={toSource} className={BUTTON} data-testid="jump-to-text">Jump to text</button> : null}
      </p>
    </section>

    {/* Ben, 2026-10-17 (plan finding (42)): "'provision' - should that read
        as How Corpus Interpreted (or sometihng better osunding!) and then
        'clause' - what is that? The full section it comes from? Be
        clearer?" The words block is "How Corpus read it" (the summary and
        the cited words are the reading, not the provision itself; "read"
        is the plain verb for what Corpus did). The clause block is
        "Source text · Section 5.02(f)" with a one-line note that it is the
        full section the words come from, the cited words marked; the tab
        that holds the same text is "Source text". */}
    <section data-testid="evidence-words">
      <p className={HEADING}>How Corpus read it</p>
      {fact.headline?.summary ? <p className={`mt-[7px] ${BODY}`} data-testid="evidence-summary">{fact.headline.summary}{sourceChip('summary')}</p> : null}
      {components.length > 1 ? <p className={`mt-[4.5px] ${NOTE}`} data-testid="evidence-basis-count">Read together, {components.length} components</p> : null}
      {component ? components.map((item) => <p key={item.component_id} className={`mt-[4.5px] ${BODY}`}>&ldquo;{hidePageFooters(item.text)}&rdquo;{sourceChip(item.component_id)}</p>) : <p className={`mt-[4.5px] ${NOTE}`}>The whole fact is marked in the clause below; select a pill for the words behind one reading.</p>}
    </section>

    {clauseParts ? <section data-testid="evidence-clause">
      <p className={HEADING}>{fact.section_reference ? `Source text · ${displaySectionReference(fact.section_reference)}` : 'Source text'}</p>
      <p className={`mt-[2.5px] ${NOTE}`} data-testid="evidence-clause-note">The full section these words come from, as drafted; the cited words are marked.</p>
      <div className={`mt-[7px] ${BODY}`} data-testid="evidence-clause-text">{(() => {
        let anchored = false;
        return clauseLines.map((line, lineIndex) => (
          <p key={lineIndex} className={`${lineIndex ? 'mt-[7px]' : ''} ${LIMB_INDENT[line.depth] || ''}`.trim()} data-testid="clause-line" data-depth={line.depth || undefined}>
            {line.fragments.map((part, index) => {
              if (part.level === 'strong') {
                const ref = anchored ? undefined : markRef; anchored = true;
                return <mark key={index} ref={ref} className="bg-amber-200" data-level="strong">{part.text}</mark>;
              }
              if (part.level === 'light') {
                const ref = anchored || highlightRanges.length ? undefined : markRef; if (!highlightRanges.length) anchored = true;
                return <mark key={index} ref={ref} className="bg-amber-50 text-ink" data-level="light">{part.text}</mark>;
              }
              return <span key={index}>{part.text}</span>;
            })}
          </p>
        ));
      })()}</div>
    </section> : null}

    <details data-testid="supporting-record-detail">
      <summary className={`cursor-pointer list-none ${BODY} [&::-webkit-details-marker]:hidden`}><span className="mr-[4.5px] inline-block text-[9px]" aria-hidden="true">&#9654;</span>Supporting record detail</summary>
      <div className="mt-[9.5px] space-y-[9.5px]">
        {recordDetail}
      </div>
    </details>

    </>}

    {tab !== 'source' ? null : <>
    {clauseParts ? <section data-testid="evidence-source-clause">
      {sourceHref && (component || fact.components[0]) && <a className={TEXT_LINK}
        href={sourceHref(component || fact.components[0])}>
        Read the cited passage in the agreement
      </a>}
      <p className={HEADING}>{fact.section_reference ? `Source text · ${displaySectionReference(fact.section_reference)}` : 'Source text'}</p>
      <p className={`mt-[2.5px] ${NOTE}`}>The full section these words come from, as drafted; the cited words are marked.</p>
      <div className={`mt-[7px] ${BODY}`}>{clauseLines.map((line, lineIndex) => (
        <p key={lineIndex} className={`${lineIndex ? 'mt-[7px]' : ''} ${LIMB_INDENT[line.depth] || ''}`.trim()} data-testid="clause-line" data-depth={line.depth || undefined}>
          {line.fragments.map((part, index) => (part.level === 'strong'
            ? <mark key={index} className="bg-amber-200" data-level="strong">{part.text}</mark>
            : (part.level === 'light' ? <mark key={index} className="bg-amber-50 text-ink" data-level="light">{part.text}</mark> : <span key={index}>{part.text}</span>)))}
        </p>
      ))}</div>
    </section> : <section><p className={`${NOTE}`}>The section text is not available for this fact.</p></section>}
    <section>{recordDetail}</section>
    </>}

    {tab !== 'comments' || !reviewItem ? null : (
    <section data-testid="evidence-review-trail-section">
      <p className={HEADING}>Review trail</p>
      <div className="mt-[7px]">
        <ReviewTrail reviewItem={reviewItem} onDecision={onDecision} onComment={onComment} onReset={onReset} busy={busy} />
      </div>
    </section>
    )}
    </div>
    {linkedDefinition ? <LinkedDefinition definition={linkedDefinition} onOpen={onOpenDefinition} /> : null}
  </aside>;
}

function RecordDetailBlocks({ checks, provenance }) {
  return <>
    <section data-testid="evidence-checks">
      <p className={LABEL}>Checks the code ran</p>
      {checks.length === 0
        ? <p className="mt-[2.5px] text-[10.5px] font-ui text-[#0B3D71]">All structural checks passed.</p>
        : <ul className="mt-[2.5px] list-disc space-y-[1px] pl-[9.5px] text-[10.5px] font-ui text-seller">{checks.map((problem, index) => <li key={index}>{problem}</li>)}</ul>}
    </section>

    <section data-testid="evidence-provenance">
      <p className={LABEL}>Provenance</p>
      {provenance ? <dl className="mt-[2.5px] space-y-[1px] text-[10.5px] font-ui text-inkMid">
        {provenance.run_id ? <div><dt className="inline font-medium text-[#6b6b6b]">Run: </dt><dd className="inline">{provenance.run_id}{provenance.generation ? ` (generation ${provenance.generation})` : ''}</dd></div> : null}
        {provenance.schema_version ? <div><dt className="inline font-medium text-[#6b6b6b]">Schema: </dt><dd className="inline">{provenance.schema_version}</dd></div> : null}
        {provenance.prompt_bundle ? <div><dt className="inline font-medium text-[#6b6b6b]">Prompt bundle: </dt><dd className="inline">{provenance.prompt_bundle}</dd></div> : null}
        {provenance.model ? <div><dt className="inline font-medium text-[#6b6b6b]">Model: </dt><dd className="inline">{provenance.model}</dd></div> : null}
      </dl> : <p className={`mt-[2.5px] ${NOTE}`}>Provenance unavailable.</p>}
    </section>
  </>;
}
