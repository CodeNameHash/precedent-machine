# Product

Status: provisional until the remaining implementation contracts close. Product
scope authority already fixes public launch to the 2010-present US public M&A
universe with Deal Terms coverage.

## Current private Sale Process delivery, approved 2026-09-13

The immediate product is the Background-only system in `docs/core/PLAN.md`:
Metsera first, then suitable existing authorised deals, no more than five.
The 50-deal and public programme sections below describe later scope, not
prerequisites to this private product. Existing held runs remain held.

Use one source-backed event account for the concise timeline, Proposals, Process,
Board meetings, Documents, Advisers and search. Preserve full supporting detail
and the original source order behind the short reading view. Use the approved
B/C event forms with the shared right panel, inline sources and persistent
comments. Do not substitute a polished source-led draft for the integrated product.

Combine independent source-led event reading and detailed related-passage
extraction. Resolve differences against exact evidence. Search uses coded fields,
detailed text and Background passages; summaries are not the only search input.
Answers distinguish disclosed facts from interpretations and unknowns. Counts
and exhaustive claims require a complete defined scope, not ranked search hits.
Routine model checks do not require per-fact Ben confirmation and do not count
as human review. Genuine unresolved claims remain visible and qualified.

## Product promise

The product is one system for US public-company M&A deals. A user starts with a
deal, a company, a person, an adviser, a document, or a legal question. The
system returns structured answers, comparable precedents, and direct source
evidence.

The deal is the shared object. Product modules add different legal views of the
same deal. Modules can work alone, but their facts must be reusable by the deal
page, search, alerts, drafting, and later modules.

Public launch is not an open scope choice. It covers the 2010-present US public
M&A universe and includes Deal Terms coverage for that governed universe.

## Product surfaces

### Core product

- Deal index with structured filters and natural-language search.
- Deal page with the transaction, legal structure, status, parties, advisers,
  documents, important process facts, and links into each available module.
- Entity pages for companies, advisers, law firms, lawyers, directors, and
  officers where the source data supports them.
- A signed-but-not-closed status view. It shows the required SEC filing path,
  vote or tender state, HSR and each specifically named regulatory approval,
  with the last disclosed state, source date and staleness. It does not infer
  satisfaction of general closing conditions.
- At public scale, alerts for new deals, new filings, status changes, and
  user-selected subjects.
- Direct evidence and correction history for every legal answer.

The DealPoint Data tear sheet is a fact checklist, not a design model. The
internal-proof Overview field set is:

- announced, signing, vote and closing dates;
- current status, attitude, acquisition form, merger structure and governing
  law;
- headline and contingent consideration, equity value, enterprise value,
  premiums and source of funds;
- legal and financial advisers, named lawyers, disclosed adviser fees and
  opinion status;
- competing bidders, deal-jump status and current or withdrawn competing bids;
- shareholder support, special-committee status, vote requirements and results;
- material pre-closing filings, approvals and open conditions;
- the source-document set and amendment history;
- selected headline agreement terms already produced by Deal Terms.

The field set and typed absence treatment are locked below. W2 still seals the
exact source, evidence and interface field names before implementation.

Reference lessons:

- FactSet shows how one stable entity header can support many independent
  modules. Reuse that structural idea, not its finance-terminal density.
- DealPoint's search screen exposes many fields but makes the user know the
  database before asking a question. Keep structured filters for precision, but
  make concept search and natural-language search first-class.
- DealPoint's tear sheet is comprehensive but flat. Group facts by lawyer task,
  show the important state first, and let the user open evidence or the owning
  module for depth.

### Deal Terms

Deal Terms is the user-facing name for the existing Precedent Machine capability
inside the combined product. Precedent Machine remains the name of the separate
repository and programme. Its existing review, search and comparison interfaces
move into the shared shell. This repository consumes released outputs. It does
not share runtime code, a database, CI or credentials with Precedent Machine.

The left navigation opens the full Deal Terms product. Its first items are Terms
Summary, Provision Analysis, Compare Deals and Search Precedents. The Overview
can repeat important terms, but Deal Terms owns their meaning, evidence,
correction and comparison logic.
The internal proof includes all current read-only Deal Terms behaviours that
arrive through the verified external package. Draft review, redlining,
comments, and instructed revision remain future gated capabilities.

Post-launch branches can analyse other document classes. Priority candidates
include NDAs, CVR agreements, voting agreements, support agreements, equity
commitment letters, guarantees, and adviser engagement letters. Draft review,
redlining, comments, and revision are later Deal Terms capabilities.

### Sale Process

This module is a text-first guide to what the filed disclosure says happened.
It preserves the exact sentence and paragraph sequence, admitted source spans
and governed process concepts. It then links those disclosure units to
structured events and facts, including bids, bidders, price changes,
exclusivity, deal jumps, conflicts, board and committee meetings, and the
participants or attendees actually named in the disclosure.

The internal proof includes the disclosure reader, structured timeline,
derived facts with their workings, direct evidence, corrections, legal review,
precedent-situation retrieval, exact wording comparison and search across all
50 proof deals. The full module keeps source order and wording. It does not
collapse the process into a loose event summary.

The left navigation opens the full Sale Process product. Its first items are
Bidders and Bids, Price Path, Exclusivity, Deal Jump and Full Timeline. The
Overview shows only the principal process measures and governed attention
facts, such as a deal jump, price change, active conflict or comparison
exception.

A later post-launch track may implement Chronology-to-Background drafting and
Draft chronology review and comparator analysis. It may use a private
chronology under a separate private-data boundary plus the same released
text-first substrate and selected precedents to draft or reverse-review
Background disclosure. Model output stays candidate-only until deterministic
validation confirms exact source-word traceability. This track is not part of
the 50-deal internal proof release or public launch.

### Opinions and Projections

The internal proof shows advisers under the party they advise. It also records
fees, opinion existence and date, opinion provider, analyses used, and the
number of disclosed projection versions. If more than one version is disclosed,
it records what changed and links each statement to evidence.

A later adviser-form library can compare the deal disclosure and opinion with
the adviser’s own forms. It must not label a term unusual until the relevant
form corpus and comparison rule are governed. Disclosure drafting can then use
the same typed methods, assumptions, conflicts, fee and projection facts. It is
a separate drafting capability, not a second extraction model.

### Management and Interests

This module joins merger-agreement treatment with proxy disclosure. It can show
award treatment, vesting, cash-out and rollover, gross-ups, change-of-control
payments, golden-parachute amounts, retention and employment arrangements, and
person-level disclosed interests.

## Release meaning

The internal proof is a feature-complete product on the fixed 50-deal corpus.
Public launch expands deal coverage, historical depth, automation, performance,
and operating reliability. Public launch is not the first availability of core
Deal Terms or Sale Process features.

The intended public corpus is the already-authorised 2010-present U.S. public
M&A universe. Remaining public-product policy work is the access model, login
model, enterprise controls and the machine-readable inclusion rules that apply
that authorised scope.

## Design constraints

- Do not show an empty module on a deal page.
- Do not use a generic “lawyer summary”. Show named facts and modules.
- Keep quick deal facts on the overview even when a deeper module owns them.
- Every answer must disclose why the system reached it and link to evidence.
- A fact can be absent, not applicable, not examined, failed, or present. Do not
  use a blank value to hide these differences.
- New modules must reuse shared deal, document, party, person, evidence,
  correction, and revision identities.

## Design basis

The existing Deal Storylines and Precedent Machine interfaces are the primary
design source. Preserve their strongest shared ideas:

- a stable deal masthead with party identity, status and headline terms;
- compact legal information with a clear reading order;
- module navigation that does not move as modules are added;
- editorial document typography beside structured analysis;
- direct evidence, source context and correction controls near each answer;
- restrained paper, ink and blue colour language;
- tables for exact comparison and cards only when they improve hierarchy.

External references are an interaction library, not a replacement visual
identity:

- [Beautiful UI](https://www.beautifului.dev/) for the programme flowchart,
  agent task rows, search, evidence context, approvals and proposed-change
  diffs;
- [beUI](https://beui.dev/) for compact expandable controls, tabs, drawers and
  state changes;
- [Transitions.dev](https://transitions.dev/) for restrained panel, tab,
  loading and value-change transitions;
- [shadcn/ui](https://ui.shadcn.com/) for accessible primitives that are copied
  into and owned by the product;
- [Rare UI](https://www.rareui.com/) only for an occasional distinctive moment,
  never for core legal reading or data tables;
- the supplied [Machina reference](https://x.com/EXM7777/status/2092250905655812121)
  for its method: curate a small set of good components, copy their code into
  the product, and adapt them to one coherent product language.

The product must not look like a stock component-library demo. Motion must show
cause and effect, such as opening evidence, changing a filter, or moving a
workstream. It must not decorate static legal information. Support reduced
motion. Use a calm default density, with an optional denser view for tables and
comparison.

The first W1 prototype is the Metsera / Pfizer deal. It must test the common
shell, the Overview hierarchy, module navigation, source evidence, and the
signed-but-not-closed state. The programme administration flowchart uses the
same design language but remains a separate internal surface.

The approved direction for the deal page is:

- one stable left navigation, with Overview first and full module pages below;
- equal visual prominence for target and acquirer, with advisers under the
  party they advise;
- one short line for signed, announced, revised and closed dates;
- one collapsible Overview containing Economics, Structure and Legal Deal
  Points;
- Economics includes cash, stock or contingent consideration, equity value,
  enterprise value and premia;
- Structure includes transaction form, consideration form, funding, controller,
  rollover, voting support and special-committee status;
- Legal Deal Points leads with fees and triggers, then non-solicit, match rights,
  fiduciary outs, force-the-vote, antitrust conditions and efforts, remedy
  limits, and outside date;
- a Details section contains collapsible module summaries with key terms and
  governed attention facts;
- the Sale Process summary includes parties contacted, bidders, finalists, bid
  rounds, time to signing, price path, exclusivity periods and deal jumps; and
- the left navigation opens the complete module page and can expose a module
  submenu. It does not scroll to the summary on Overview.

### Overview field lock

The DealPoint Data Metsera / Pfizer tear sheet supplied on 2026-09-03 is a
field inventory, not a page design. The first Overview should use this smaller
lawyer-oriented set:

- masthead: target, acquirer, tickers, current deal status, signed, announced,
  revised and closed dates, and advisers grouped under the party they advise;
- Economics: current and original price, each consideration component, cash or
  stock mix, contingent consideration ceiling without adding it to firm value,
  equity value, enterprise value, unaffected, 1-day, 30-day and 90-day premia,
  and source of funds;
- Structure: merger, tender or other transaction path, legal merger structure,
  percentage sought, governing law, controller, rollover, special committee,
  written consent, voting or support agreement percentage, target vote and
  acquirer vote if required;
- Legal Deal Points: target fee and triggers, tail and expense reimbursement,
  reverse fee or willful-breach damages, no-solicit, fiduciary outs, board
  recommendation duties and change triggers, initial and later match periods,
  match fall-away, force-the-vote, antitrust condition, efforts standard,
  remedy limit and outside date; and
- attention facts: signed agreement amendment, deal jump, competing signed
  transaction, price or fee change, active conflict, and a governed
  comparison exception. The proof does not call free-form model output
  “unusual”.

Specific performance is not an Overview field. It remains available inside
Deal Terms. A zero is displayed only when zero is the sourced answer. Unknown,
not disclosed and not examined stay distinct.

### Pending-deal tracker lock

For the internal proof, the pending-deal tracker should show only observable
milestones:

- required SEC process filing and whether it was made, including proxy,
  tender and registration-statement paths where applicable;
- target shareholder approval or tender expiration, and acquirer approval if
  required;
- HSR status;
- each specifically named foreign investment, industry or other regulatory
  approval; and
- the last disclosed state, source date and stale-state warning for each item.

Representations, covenant compliance, MAE, no-injunction and other general
closing conditions stay in Deal Terms. The tracker does not assert that these
conditions are satisfied unless an admitted source says so.

### Management and Interests proof lock

The proof should include:

- agreement treatment for each disclosed award class;
- named-person cash-out, vesting, rollover and retained-equity outcomes;
- golden-parachute total and disclosed components;
- change-of-control, retention and new or amended employment arrangements;
- gross-up, cutback and 280G treatment where disclosed; and
- both passages when agreement treatment and disclosed outcome appear to
  conflict.

The proof does not include tax advice, undisclosed payment estimates, full
historical compensation analysis or drafting. Those are later module work.

## Remaining implementation contracts

- Approval or replacement of the exact 50 transactions proposed in
  `docs/core/PROOF-CORPUS-PROPOSAL.json`. A-0008 delivered the producer row for
  the fixed transaction identified as Modiv. A provisional SEC exhibit review
  identifies the parties and target CIK. W6A must still admit and verify that
  source, confirm the process-filing path and mint the transaction anchor and
  ordinal before the proposal can be approved.
- Public access model, login model, and enterprise controls.
- Public launch scope is already authorised for the 2010-present U.S. public M&A universe, and that scope requires Deal Terms coverage.
- W11 owns alert defaults, subscription safety, unsubscribe, delivery audit and account binding inside the already-approved public alert scope.
