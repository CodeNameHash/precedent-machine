import Head from 'next/head';
import { useRouter } from 'next/router';
import { useEffect, useMemo, useState } from 'react';
import styles from './deal-workflows.module.css';

const VIEWS = ['documents', 'sale-process', 'deal-terms', 'pending'];
const VARIANTS = ['A', 'B', 'C'];

export async function getServerSideProps() {
  if (process.env.NODE_ENV !== 'development') return { notFound: true };
  return { props: {} };
}

const SHELL = {
  target: 'Metsera, Inc.',
  targetTicker: 'Nasdaq: MTSR',
  acquirer: 'Pfizer Inc.',
  acquirerTicker: 'NYSE: PFE',
  status: 'Signed, pending close',
  dates: [
    { label: 'Signed', value: 'August 10, 2026' },
    { label: 'Announced', value: 'August 11, 2026' },
    { label: 'Revised', value: 'August 28, 2026' },
    { label: 'Closed', value: 'Not closed' }
  ],
  targetAdvisers: [
    ['Legal', 'Wachtell, Lipton, Rosen & Katz'],
    ['Financial', 'Goldman Sachs']
  ],
  acquirerAdvisers: [
    ['Legal', 'Cravath, Swaine & Moore LLP'],
    ['Financial', 'Centerview Partners']
  ]
};

const VIEW_COPY = {
  documents: {
    title: 'Documents and amendment chain',
    intro:
      'This throwaway route shows the document-set workflow only. It uses fixture data and mock evidence labels. It does not read live filings or production routes.'
  },
  'sale-process': {
    title: 'Sale Process disclosure reader',
    intro:
      'This throwaway route keeps the filed narrative first. The structured markers and evidence are fixture-only. No extraction or precedent engine is implied.'
  },
  'deal-terms': {
    title: 'Deal Terms entry and correction handoff',
    intro:
      'This throwaway route tests module entry, subnavigation and a mock evidence-to-correction handoff. It does not load a live package or mutate any record.'
  },
  pending: {
    title: 'Signed-but-not-closed tracker',
    intro:
      'This throwaway route shows observable milestones only. It uses fixture states and mock staleness. It does not assert undisclosed closing-condition satisfaction.'
  }
};

const DOC_FIXTURE = {
  summary: [
    ['Document set', '7 source documents in the proof pack'],
    ['Key point', 'Execution agreement and later amendment stay in one transaction'],
    ['Evidence', 'Mock links only, no admitted byte service'],
    ['Workflow note', 'Filing amendment and instrument amendment remain separate']
  ],
  families: [
    {
      title: 'Merger agreement lineage',
      note: 'Instrument amendments stay in the same transaction and extend the chain, not the corpus count.',
      steps: [
        {
          step: 'Exec',
          title: 'Agreement and plan of merger',
          meta: 'Filed August 11, 2026 · Instrument version 1 · Exhibit 2.1',
          detail: 'Establishes baseline price, reverse termination fee and outside date.'
        },
        {
          step: 'Amend',
          title: 'Amendment No. 1 to merger agreement',
          meta: 'Filed August 29, 2026 · Instrument version 2 · Exhibit 2.1/A',
          detail: 'Revises price and outside date. Remains one agreement lineage.'
        }
      ]
    },
    {
      title: 'Proxy and filing amendments',
      note: 'Filing amendments update the SEC disclosure path, not the transaction identity.',
      steps: [
        {
          step: 'DEFM14A',
          title: 'Definitive proxy statement',
          meta: 'Filed August 18, 2026 · SEC filing version 1',
          detail: 'Contains background of the merger and shareholder vote materials.'
        },
        {
          step: 'DEFM14A/A',
          title: 'Proxy amendment',
          meta: 'Filed August 31, 2026 · SEC filing version 2',
          detail: 'Adds supplemental disclosure and refreshed meeting logistics.'
        }
      ]
    },
    {
      title: 'Duplicate-byte and party release examples',
      note: 'Same bytes from two hosts stay typed as duplicate-source cases, not new documents.',
      steps: [
        {
          step: '8-K',
          title: 'Signing press release attachment',
          meta: 'Filed August 11, 2026 · Duplicate bytes of party release',
          detail: 'Shows the fixture-only duplicate-byte classification.'
        }
      ]
    }
  ]
};

const READER_FIXTURE = {
  concepts: ['outreach', 'bid', 'exclusivity', 'price change', 'committee meeting', 'conflict'],
  paragraphs: [
    {
      lead: 'June 30, 2026.',
      text:
        ' The Metsera board directed management to begin a limited outreach process. Goldman Sachs contacted three counterparties and one counterparty requested additional diligence materials.'
    },
    {
      lead: 'July 8, 2026.',
      text:
        ' Pfizer submitted an initial written indication at $31.00 per share, subject to exclusivity and confirmatory diligence. The special committee met that evening and requested a higher offer.'
    },
    {
      lead: 'August 2, 2026.',
      text:
        ' After further negotiation, Pfizer increased its offer to $34.50 per share. Metsera then granted a short exclusivity period while counsel marked the merger agreement.'
    }
  ],
  markers: [
    ['Outreach cluster', 'Parties contacted, diligence access, process start'],
    ['Bid cluster', 'Initial indication, counterproposal, revised bid'],
    ['Exclusivity cluster', 'Start, duration, expiry risk'],
    ['Evidence', 'Mock spans only, source text stays primary']
  ],
  evidence: {
    title: 'Mock evidence drawer',
    source: 'DEFM14A, background of the merger, paragraph 23',
    excerpt:
      '“Pfizer submitted an initial written indication at $31.00 per share, subject to exclusivity and confirmatory diligence.”',
    route: 'Mock correction handoff only. No live review queue.'
  }
};

const TERMS_FIXTURE = {
  sections: ['Terms Summary', 'Provision Analysis', 'Compare Deals', 'Search Precedents'],
  summaries: [
    ['Headline terms', '$34.50 cash consideration, revised from $31.00'],
    ['Protection set', 'No-solicit, fiduciary out, reverse termination fee'],
    ['Serving rule', 'Overview may repeat key terms, but Deal Terms owns meaning and evidence'],
    ['Correction rule', 'Mock handoff only. Core does not edit the term in place']
  ],
  subnav: [
    { id: 'summary', label: 'Terms Summary' },
    { id: 'analysis', label: 'Provision Analysis' },
    { id: 'compare', label: 'Compare Deals' },
    { id: 'search', label: 'Search Precedents' }
  ]
};

const PENDING_FIXTURE = {
  items: [
    {
      title: 'SEC process filing',
      detail: 'Definitive proxy statement filed. Proxy amendment later filed with supplemental disclosure.',
      state: 'current',
      badge: 'Filed',
      asOf: 'August 31, 2026'
    },
    {
      title: 'Target shareholder approval',
      detail: 'Meeting scheduled. No completed vote disclosed yet.',
      state: 'stale',
      badge: 'Awaiting vote',
      asOf: 'August 31, 2026'
    },
    {
      title: 'HSR',
      detail: 'HSR submitted. Early termination not disclosed.',
      state: 'current',
      badge: 'Pending',
      asOf: 'August 28, 2026'
    },
    {
      title: 'Other named regulatory approvals',
      detail: 'No other named approvals in the fixture package.',
      state: 'current',
      badge: 'None named',
      asOf: 'August 31, 2026'
    },
    {
      title: 'General closing conditions',
      detail: 'Stay in Deal Terms. This tracker does not assert actual satisfaction without disclosure.',
      state: 'blocked',
      badge: 'Not shown as satisfied',
      asOf: 'Scope rule'
    }
  ]
};

function safeView(value) {
  return VIEWS.includes(value) ? value : 'documents';
}

function safeVariant(value) {
  return VARIANTS.includes(value) ? value : 'A';
}

function useQueryState() {
  const router = useRouter();
  const view = safeView(typeof router.query.view === 'string' ? router.query.view : 'documents');
  const variant = safeVariant(typeof router.query.variant === 'string' ? router.query.variant : 'A');

  const update = (nextView, nextVariant) => {
    router.replace(
      {
        pathname: router.pathname,
        query: { view: nextView, variant: nextVariant }
      },
      undefined,
      { shallow: true }
    );
  };

  return { router, view, variant, update };
}

function viewRoute(view, variant) {
  return `/admin/prototype/deal-workflows?view=${view}&variant=${variant}`;
}

function isTypingTarget(target) {
  if (!target || typeof target !== 'object') return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function PartyMeta({ title, items }) {
  return (
    <div>
      <div className={styles.metaGroupTitle}>{title}</div>
      <div className={styles.metaList}>
        {items.map(([label, value]) => (
          <div key={`${title}-${label}`} className={styles.metaRow}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

function Shell({ view, variant, setView }) {
  const mastheadClass =
    variant === 'A' ? styles.mastheadA : variant === 'B' ? styles.mastheadB : styles.mastheadC;
  const dateLineClass =
    variant === 'A' ? styles.dateLineA : variant === 'B' ? styles.dateLineB : styles.dateLineC;

  return (
    <>
      <aside className={styles.sidebar}>
        <div className={styles.brand}>
          <span className={styles.eyebrow}>Dev-only prototype</span>
          <h1 className={styles.brandTitle}>Metsera / Pfizer</h1>
          <div className={styles.brandMeta}>
            Throwaway W1 workflow route.
            <br />
            Fixture data only.
          </div>
        </div>

        <nav className={styles.nav} aria-label="Workflow views">
          {VIEWS.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setView(item)}
              className={`${styles.navButton} ${view === item ? styles.navButtonActive : ''}`}
            >
              <span className={styles.navLabel}>{VIEW_COPY[item].title}</span>
              <span className={styles.navHint}>{VIEW_COPY[item].intro}</span>
            </button>
          ))}
        </nav>
      </aside>

      <main className={styles.main}>
        <header className={styles.header}>
          <div className={styles.headerTop}>
            <div>
              <span className={styles.eyebrow}>Internal-proof shell contract</span>
              <h2 className={styles.headerTitle}>{VIEW_COPY[view].title}</h2>
              <div className={styles.headerMeta}>
                <span className={styles.chip}>Variant {variant}</span>
                <span className={styles.chip}>Black-and-white shell</span>
                <span className={styles.chip}>Fixture and prototype notice always visible</span>
              </div>
            </div>
          </div>

          <div className={`${styles.masthead} ${mastheadClass}`}>
            <div className={styles.partyCard}>
              <div className={styles.partyLabel}>Target</div>
              <div className={styles.partyName}>{SHELL.target}</div>
              <div className={styles.partyTicker}>{SHELL.targetTicker}</div>
              <div className={styles.partyMeta}>
                <PartyMeta title="Advisers" items={SHELL.targetAdvisers} />
              </div>
            </div>

            <div className={styles.centreBadge}>{SHELL.status}</div>

            <div className={styles.partyCard}>
              <div className={styles.partyLabel}>Acquirer</div>
              <div className={styles.partyName}>{SHELL.acquirer}</div>
              <div className={styles.partyTicker}>{SHELL.acquirerTicker}</div>
              <div className={styles.partyMeta}>
                <PartyMeta title="Advisers" items={SHELL.acquirerAdvisers} />
              </div>
            </div>
          </div>

          <div className={`${styles.dateLine} ${dateLineClass}`}>
            {SHELL.dates.map((item) => (
              <div key={item.label} className={styles.dateItem}>
                <strong>{item.label}:</strong> {item.value}
              </div>
            ))}
          </div>
        </header>
      </main>
    </>
  );
}

function DocumentsView({ variant }) {
  const layoutClass =
    variant === 'A' ? styles.documentsLayoutA : variant === 'B' ? styles.documentsLayoutB : styles.documentsLayoutC;

  return (
    <div className={`${styles.documentGrid} ${layoutClass}`}>
      <section className={styles.panel}>
        <div className={styles.panelHeader}>
          <h3 className={styles.panelTitle}>Document set</h3>
          <div className={styles.panelIntro}>
            One transaction, multiple document identities. Filing amendments and instrument amendments stay distinct.
          </div>
        </div>
        <div className={styles.stack} style={{ padding: 18 }}>
          {DOC_FIXTURE.families.map((family) => (
            <div key={family.title} className={styles.documentCard}>
              <h4 className={styles.documentTitle}>{family.title}</h4>
              <div className={styles.muted}>{family.note}</div>
              <div className={styles.documentChain}>
                {family.steps.map((step) => (
                  <div key={`${family.title}-${step.title}`} className={styles.chainItem}>
                    <div className={styles.chainStep}>{step.step}</div>
                    <div className={styles.chainBody}>
                      <strong>{step.title}</strong>
                      <div className={styles.chainMeta}>{step.meta}</div>
                      <div className={styles.muted}>{step.detail}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <aside className={styles.sidePanel}>
        <div className={styles.sidePanelHeader}>
          <h3 className={styles.panelTitle}>Workflow checks</h3>
        </div>
        <div className={styles.summaryGrid}>
          {DOC_FIXTURE.summary.map(([label, value]) => (
            <div key={label} className={styles.summaryCard}>
              <div className={styles.metaGroupTitle}>{label}</div>
              <div className={styles.muted}>{value}</div>
            </div>
          ))}
        </div>
      </aside>
    </div>
  );
}

function ReaderParagraph({ paragraph, index, variant }) {
  if (variant === 'A') {
    return (
      <p className={styles.readerParagraph}>
        <strong>{paragraph.lead}</strong>
        <span className={styles.concept}> {paragraph.text}</span>
      </p>
    );
  }

  if (variant === 'B') {
    return (
      <div className={styles.readerCard}>
        <div className={styles.metaGroupTitle}>Paragraph {index + 1}</div>
        <p className={styles.readerParagraph}>
          <strong>{paragraph.lead}</strong>
          <span className={styles.conceptSoft}> {paragraph.text}</span>
        </p>
      </div>
    );
  }

  return (
    <div className={styles.readerCard}>
      <div className={styles.metaGroupTitle}>Source passage</div>
      <p className={styles.readerParagraph}>
        <strong>{paragraph.lead}</strong>
        <span className={styles.concept}> {paragraph.text}</span>
      </p>
    </div>
  );
}

function SaleProcessView({ variant, evidenceOpen, setEvidenceOpen }) {
  const layoutClass =
    variant === 'A' ? styles.readerLayoutA : variant === 'B' ? styles.readerLayoutB : styles.readerLayoutC;

  return (
    <div className={layoutClass}>
      {variant === 'C' && (
        <aside className={styles.conceptRail}>
          <div className={styles.metaGroupTitle}>Concept markers</div>
          <div style={{ marginTop: 12 }}>
            {READER_FIXTURE.concepts.map((concept) => (
              <span key={concept} className={styles.conceptTag}>
                {concept}
              </span>
            ))}
          </div>
        </aside>
      )}

      <section className={styles.panel}>
        <div className={styles.panelHeader}>
          <h3 className={styles.panelTitle}>Source text first</h3>
          <div className={styles.panelIntro}>
            The reader keeps disclosure order first. Structured markers and evidence sit beside the text.
          </div>
        </div>
        <div className={styles.readerText}>
          {READER_FIXTURE.paragraphs.map((paragraph, index) => (
            <ReaderParagraph key={paragraph.lead} paragraph={paragraph} index={index} variant={variant} />
          ))}
          <div>
            <button
              type="button"
              className={`${styles.mockButton} ${evidenceOpen ? styles.mockButtonActive : ''}`}
              onClick={() => setEvidenceOpen((value) => !value)}
            >
              {evidenceOpen ? 'Hide mock evidence' : 'Open mock evidence'}
            </button>
          </div>
        </div>
      </section>

      <aside className={styles.sidePanel}>
        <div className={styles.sidePanelHeader}>
          <h3 className={styles.panelTitle}>Reader markers</h3>
          <div className={styles.sideCopy}>Concept markers stay bounded and cite source text. They do not replace the narrative.</div>
        </div>
        <div style={{ padding: 18 }}>
          <ul className={styles.markerList}>
            {READER_FIXTURE.markers.map(([label, value]) => (
              <li key={label}>
                <strong>{label}:</strong> {value}
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}

function DealTermsView({ variant, activeSection, setActiveSection, correctionOpen, setCorrectionOpen }) {
  const layoutClass =
    variant === 'A' ? styles.termsLayoutA : variant === 'B' ? styles.termsLayoutB : styles.termsLayoutC;

  return (
    <div className={styles.panel}>
      <div className={styles.panelHeader}>
        <h3 className={styles.panelTitle}>Deal Terms entry</h3>
        <div className={styles.panelIntro}>
          Overview can repeat terms, but Deal Terms owns term meaning, evidence, correction and comparison logic.
        </div>
      </div>

      <div className={styles.subnavWrap}>
        {TERMS_FIXTURE.subnav.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveSection(item.id)}
            className={`${styles.subnavButton} ${activeSection === item.id ? styles.subnavButtonActive : ''}`}
          >
            {item.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setCorrectionOpen((value) => !value)}
          className={`${styles.mockButton} ${correctionOpen ? styles.mockButtonActive : ''}`}
        >
          {correctionOpen ? 'Hide mock correction handoff' : 'Open mock correction handoff'}
        </button>
      </div>

      <div className={`${styles.termsGrid} ${layoutClass}`}>
        <section className={styles.summaryCard}>
          <div className={styles.metaGroupTitle}>Active destination</div>
          <h4 className={styles.summaryCardTitle}>
            {TERMS_FIXTURE.subnav.find((item) => item.id === activeSection)?.label}
          </h4>
          <ul className={styles.summaryMetrics}>
            {TERMS_FIXTURE.summaries.map(([label, value]) => (
              <li key={label}>
                <strong>{label}:</strong> {value}
              </li>
            ))}
          </ul>
        </section>

        <section className={styles.summaryCard}>
          <div className={styles.metaGroupTitle}>Entry contract</div>
          <ul className={styles.markerList}>
            {TERMS_FIXTURE.sections.map((section) => (
              <li key={section}>{section}</li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

function PendingView({ variant }) {
  const layoutClass =
    variant === 'A' ? styles.trackerLayoutA : variant === 'B' ? styles.trackerLayoutB : styles.trackerLayoutC;

  return (
    <div className={`${styles.trackerGrid} ${layoutClass}`}>
      <section className={styles.panel}>
        <div className={styles.panelHeader}>
          <h3 className={styles.panelTitle}>Observable milestones only</h3>
          <div className={styles.panelIntro}>
            This tracker reports last disclosed state, source date and staleness. General closing conditions remain outside this surface.
          </div>
        </div>
        <div style={{ padding: 18 }}>
          {PENDING_FIXTURE.items.map((item) => (
            <div key={item.title} className={styles.trackerRow}>
              <div>
                <h4 className={styles.trackerTitle}>{item.title}</h4>
                <div className={styles.muted}>{item.detail}</div>
                <div className={styles.chainMeta}>As of {item.asOf}</div>
              </div>
              <span
                className={`${styles.trackerState} ${
                  item.state === 'stale' ? styles.stale : item.state === 'blocked' ? styles.blocked : styles.current
                }`}
              >
                {item.badge}
              </span>
            </div>
          ))}
        </div>
      </section>

      <aside className={styles.sidePanel}>
        <div className={styles.sidePanelHeader}>
          <h3 className={styles.panelTitle}>Tracker scope rule</h3>
        </div>
        <div style={{ padding: 18 }}>
          <ul className={styles.statusList}>
            <li>SEC process filing path shown only when disclosed.</li>
            <li>HSR and named regulatory approvals stay separate.</li>
            <li>Other conditions are not treated as satisfied without an admitted source.</li>
            <li>Stale-state warning is a first-class display state.</li>
          </ul>
        </div>
      </aside>
    </div>
  );
}

function EvidenceAndVariantRail({ variant, view, evidenceOpen, correctionOpen }) {
  return (
    <div className={styles.stack}>
      <aside className={styles.evidenceDrawer}>
        <div className={styles.evidenceLabel}>Mock evidence and correction state</div>
        {view === 'sale-process' && evidenceOpen ? (
          <>
            <div className={styles.callout}>
              <span className={styles.calloutStrong}>{READER_FIXTURE.evidence.title}</span>
              <br />
              {READER_FIXTURE.evidence.source}
            </div>
            <div className={styles.muted}>{READER_FIXTURE.evidence.excerpt}</div>
            <div className={styles.callout}>{READER_FIXTURE.evidence.route}</div>
          </>
        ) : null}

        {view === 'deal-terms' && correctionOpen ? (
          <>
            <div className={styles.callout}>
              <span className={styles.calloutStrong}>Mock correction handoff</span>
              <br />
              Overview fact opens a Deal Terms owned correction route.
            </div>
            <div className={styles.muted}>
              Throwaway state only. No live POST, no review queue, no persistence and no in-place legal edit.
            </div>
          </>
        ) : null}

        {!((view === 'sale-process' && evidenceOpen) || (view === 'deal-terms' && correctionOpen)) ? (
          <div className={styles.muted}>
            Open the mock evidence or correction control to inspect the bounded throwaway state for this workflow.
          </div>
        ) : null}
      </aside>

      <aside className={styles.variantPanel}>
        <div className={styles.metaGroupTitle}>Variant {variant}</div>
        <ul className={styles.variantList}>
          <li>A: two-column working view.</li>
          <li>B: single-column reading view.</li>
          <li>C: split rail view with more side structure.</li>
        </ul>
      </aside>
    </div>
  );
}

function VariantSwitcher({ view, variant, setVariant }) {
  return (
    <div className={`${styles.switcher} ${styles.variantPanel}`}>
      <div className={styles.metaGroupTitle}>Dev-only variant switcher</div>
      <div className={styles.switcherBody}>
        <div className={styles.switcherRow}>
          {VARIANTS.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setVariant(item)}
              className={`${styles.mockButton} ${variant === item ? styles.mockButtonActive : ''}`}
              aria-pressed={variant === item}
            >
              Variant {item}
            </button>
          ))}
        </div>
        <div className={styles.switcherHint}>
          Use click, or <span className={styles.kbd}>←</span> and <span className={styles.kbd}>→</span> when the focus is not in a field.
          <br />
          Current view: {view}.
        </div>
      </div>
    </div>
  );
}

export default function DealWorkflowsPrototypePage() {
  const { view, variant, update } = useQueryState();
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [activeSection, setActiveSection] = useState('summary');

  const setView = (nextView) => update(nextView, variant);
  const setVariant = (nextVariant) => update(view, nextVariant);

  useEffect(() => {
    setEvidenceOpen(false);
    setCorrectionOpen(false);
  }, [view, variant]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (isTypingTarget(event.target)) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const currentIndex = VARIANTS.indexOf(variant);
      const delta = event.key === 'ArrowRight' ? 1 : -1;
      const nextIndex = (currentIndex + delta + VARIANTS.length) % VARIANTS.length;
      update(view, VARIANTS[nextIndex]);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [update, variant, view]);

  const content = useMemo(() => {
    if (view === 'documents') return <DocumentsView variant={variant} />;
    if (view === 'sale-process') {
      return <SaleProcessView variant={variant} evidenceOpen={evidenceOpen} setEvidenceOpen={setEvidenceOpen} />;
    }
    if (view === 'deal-terms') {
      return (
        <DealTermsView
          variant={variant}
          activeSection={activeSection}
          setActiveSection={setActiveSection}
          correctionOpen={correctionOpen}
          setCorrectionOpen={setCorrectionOpen}
        />
      );
    }
    return <PendingView variant={variant} />;
  }, [activeSection, correctionOpen, evidenceOpen, variant, view]);

  return (
    <div className={styles.page}>
      <Head>
        <title>Deal workflow prototype</title>
      </Head>

      <div className={styles.notice}>
        <div>
          Development-only prototype route, fixture data only, no network, no persistence, no production route changes.
        </div>
        <div>{viewRoute(view, variant)}</div>
      </div>

      <div className={styles.layout}>
        <Shell view={view} variant={variant} setView={setView} />
      </div>

      <div className={styles.body}>
        <div className={styles.workflowLayout}>
          <div className={styles.stack}>{content}</div>
          <EvidenceAndVariantRail
            variant={variant}
            view={view}
            evidenceOpen={evidenceOpen}
            correctionOpen={correctionOpen}
          />
        </div>
      </div>

      <VariantSwitcher view={view} variant={variant} setVariant={setVariant} />
    </div>
  );
}
