// WP-V5-015 (step 13) — Query IR → PostgREST query composition.
//
// "Speed is a feature": executors compose PostgREST filters/embeds/ranges
// rather than pulling whole tables (III.0: per-deal candidate sets are
// index-bounded; no cross-deal joins at request time). Every selector compiles
// to ONE request; dotted single-hop predicates compile to `!inner` embeds,
// which is exactly the EXISTS semantics the IR conventions promise.
//
// Principle 7 applies here too: the field allowlists below are the queryable
// surface. An unknown field is an ERROR — an executor never invents a column,
// never falls back to a scan.

'use strict';

/* ------------------------------ field catalogs ---------------------------- */

const T = {
  text: 'text',
  uuid: 'uuid',
  int: 'int',
  numeric: 'numeric',
  date: 'date',
  bool: 'bool',
  array: 'array',
  jsonb: 'jsonb',
};

const ACTION_FIELDS = {
  id: T.uuid,
  lineage_key: T.text,
  deal_id: T.text,
  track_id: T.uuid,
  action_type: T.text,
  occurred_on: T.date,
  date_kind: T.text,
  date_lo: T.date,
  date_hi: T.date,
  date_method: T.text,
  channel: T.text,
  valence: T.text,
  publicity: T.text,
  conditioned_on: T.array,
  cause: T.text,
  agreement_type: T.text,
  document_stage: T.text,
  attrs: T.jsonb,
  filing_version_id: T.uuid,
  char_start: T.int,
  char_end: T.int,
  context_start: T.int,
  context_end: T.int,
  verbatim_span: T.text,
  confidence: T.numeric,
  guard_passed: T.bool,
  unverified_reason: T.text,
  extractor_version: T.text,
  row_version: T.int,
};

const POSITION_FIELDS = {
  id: T.uuid,
  deal_id: T.text,
  action_id: T.uuid,
  occurrence_id: T.uuid,
  mention_id: T.uuid,
  counterparty_actor_id: T.uuid,
  term_key: T.text,
  proposed_label: T.text,
  stance: T.text,
  value_text: T.text,
  value_numeric: T.numeric,
  value_unit: T.text,
  value_struct: T.jsonb,
  proposed_by_actor_id: T.uuid,
  directed_at_actor_id: T.uuid,
  channel: T.text,
  proposal_group_id: T.uuid,
  stated_on: T.date,
  date_kind: T.text,
  is_final: T.bool,
  row_version: T.int,
};

const POSTURE_FIELDS = {
  id: T.uuid,
  deal_id: T.text,
  action_id: T.uuid,
  occurrence_id: T.uuid,
  mention_id: T.uuid,
  actor_id: T.uuid,
  directed_at_actor_id: T.uuid,
  posture_type: T.text,
  proposed_label: T.text,
  description: T.text,
  channel: T.text,
  stated_on: T.date,
  date_kind: T.text,
  row_version: T.int,
};

const TRACK_PHASE_FIELDS = {
  id: T.uuid,
  track_id: T.uuid,
  phase: T.text,
  round: T.int,
  start_action_id: T.uuid,
  end_action_id: T.uuid,
  start_lo: T.date,
  start_hi: T.date,
  end_lo: T.date,
  end_hi: T.date,
  certainty: T.text,
};

const DEAL_PHASE_FIELDS = {
  id: T.uuid,
  deal_id: T.text,
  phase: T.text,
  start_action_id: T.uuid,
  end_action_id: T.uuid,
  start_lo: T.date,
  start_hi: T.date,
  end_lo: T.date,
  end_hi: T.date,
  certainty: T.text,
};

const TRACK_FIELDS = {
  id: T.uuid,
  deal_id: T.text,
  counterparty_party_id: T.uuid,
  is_cohort: T.bool,
  cardinality: T.int,
  parent_track_id: T.uuid,
  label: T.text,
};

const PARTICIPANT_FIELDS = {
  action_id: T.uuid,
  party_id: T.uuid,
  role: T.text,
  side: T.text,
  cardinality: T.int,
  cohort_note: T.text,
};

/* -------------------- immutable-at-rest column contract -------------------- */
//
// M1 GATE FIX (release-replay drift, scripts/publish/verify-releases.js).
// Under a pinned release, a predicate may only be pushed into the PostgREST
// fetch if its column CANNOT have changed since the watermark — otherwise
// PostgREST filters live state and applyWatermark never sees the rows it was
// supposed to rewind (drift in both directions: a row corrected away since the
// release vanishes from its own published answer; a row that only matches now
// leaks into a historical one).
//
// The rule, stated as a contract and corroborated by the live ledger: a column
// is IMMUTABLE-AT-REST iff changing it would make the row a DIFFERENT row —
// i.e. it is part of the II.2 lineage match key (filing_version_id, char
// offsets, participant span) or the provenance quintuple. Everything an
// editor, a re-resolve, an overlay or a promotion can legally revise is
// MUTABLE and is evaluated only AFTER the row is rewound.
//
// Measured over the live l2_revisions history (12-deal corpus, 1,764 action +
// 1,429 position revisions), the columns observed to change are:
//   actions   row_version, produced_by_run_id, extractor_version, attrs,
//             guard_passed, unverified_reason, ACTION_TYPE (110 rows),
//             document_stage, valence, channel, date_hi, confidence
//   positions row_version, produced_by_run_id, STANCE (540 rows),
//             value_struct, TERM_KEY (5 rows)
// — and none of the identity/provenance columns below ever changed.
//
// NOTE (explicit disagreement with the gate note's example set): action_type
// is NOT immutable. II.2 says promotion "relabels the stored evidence", and
// 110 action rows have already been relabelled in this corpus. Pushing an
// action_type filter down under a pinned release would leak promoted rows into
// historical answers exactly the way stance did. Same for positions.term_key.
const IMMUTABLE_AT_REST = {
  actions: new Set([
    'id', 'lineage_key', 'deal_id',
    'filing_version_id', 'char_start', 'char_end', 'context_start', 'context_end', 'verbatim_span',
  ]),
  positions: new Set(['id', 'lineage_key', 'deal_id', 'mention_id', 'occurrence_id']),
  postures: new Set(['id', 'lineage_key', 'deal_id', 'mention_id', 'occurrence_id']),
  action_participants: new Set(['action_id', 'party_id']),
  tracks: new Set(['id', 'lineage_key', 'deal_id']),
  action_links: new Set(['id', 'lineage_key', 'from_action_id', 'link_type']),
};

// Supersession is itself revisable, so it is evaluated as-of rather than
// pushed. The columns differ per table (positions/postures carry only
// superseded_at), so they are derived from each source's own `live` filters
// instead of a global list — asking PostgREST for a column a table does not
// have is a 400, not a no-op.
function supersedeColumnsFor(src) {
  return (src.live || []).map((f) => f.split('=')[0]);
}

/** Is `column` on `table` immutable at rest (⇒ safe to push down as-of)? */
function isImmutableColumn(table, column) {
  const set = IMMUTABLE_AT_REST[table];
  return Boolean(set && set.has(column));
}

// Citation columns pulled for every span-bearing row.
const CITATION_COLS = [
  'id',
  'deal_id',
  'filing_version_id',
  'char_start',
  'char_end',
  'context_start',
  'context_end',
  'verbatim_span',
  'guard_passed',
  'unverified_reason',
  'extractor_version',
];

/**
 * Per-source description. `hops` are the ONLY dotted paths an IR may use —
 * exactly one fixed-FK hop, EXISTS semantics via `!inner` (III.0 conventions).
 */
const SOURCES = {
  actions: {
    table: 'actions',
    revisioned: true,
    fields: ACTION_FIELDS,
    // supersede-never-delete: current rows only
    live: ['superseded_by_id=is.null', 'superseded_at=is.null'],
    dealColumn: 'deal_id',
    trackColumn: 'track_id',
    spanBearing: true,
    selectCols: [
      ...CITATION_COLS,
      'track_id',
      'action_type',
      'occurred_on',
      'date_kind',
      'date_lo',
      'date_hi',
      'date_method',
      'channel',
      'valence',
      'publicity',
      'cause',
      'agreement_type',
      'document_stage',
      'conditioned_on',
      'attrs',
      'confidence',
      'row_version',
    ],
    dateInterval: (row) => [row.date_lo ?? row.occurred_on ?? null, row.date_hi ?? row.occurred_on ?? null],
    hops: {
      positions: { embed: 'positions', table: 'positions', revisioned: true, fields: POSITION_FIELDS },
      postures: { embed: 'postures', table: 'postures', revisioned: true, fields: POSTURE_FIELDS },
      action_participants: { embed: 'action_participants', table: 'action_participants', revisioned: true, fields: PARTICIPANT_FIELDS },
      participants: { embed: 'action_participants', table: 'action_participants', revisioned: true, fields: PARTICIPANT_FIELDS },
    },
  },
  positions: {
    table: 'positions',
    revisioned: true,
    fields: POSITION_FIELDS,
    live: ['superseded_at=is.null'],
    dealColumn: 'deal_id',
    spanBearing: false,
    selectCols: [
      'id',
      'deal_id',
      'action_id',
      'term_key',
      'proposed_label',
      'stance',
      'value_text',
      'value_numeric',
      'value_unit',
      'value_struct',
      'proposal_group_id',
      'stated_on',
      'date_kind',
      'is_final',
      'counterparty_actor_id',
      'channel',
      'row_version',
    ],
    // Citation + dates borrowed from the owning action (positions have no span
    // of their own). Single FK positions.action_id → actions, so the plain
    // embed name is unambiguous.
    citationEmbed: { alias: 'action', embed: 'actions', cols: [...CITATION_COLS, 'date_lo', 'date_hi', 'occurred_on', 'date_kind'] },
    dateInterval: (row) => {
      const a = row.action;
      if (a && (a.date_lo || a.date_hi || a.occurred_on)) {
        return [a.date_lo ?? a.occurred_on ?? null, a.date_hi ?? a.occurred_on ?? null];
      }
      return [row.stated_on ?? null, row.stated_on ?? null];
    },
    hops: { action: { embed: 'actions', table: 'actions', revisioned: true, fields: ACTION_FIELDS } },
  },
  postures: {
    table: 'postures',
    revisioned: true,
    fields: POSTURE_FIELDS,
    live: ['superseded_at=is.null'],
    dealColumn: 'deal_id',
    spanBearing: false,
    selectCols: [
      'id',
      'deal_id',
      'action_id',
      'posture_type',
      'proposed_label',
      'description',
      'actor_id',
      'directed_at_actor_id',
      'channel',
      'stated_on',
      'date_kind',
      'row_version',
    ],
    citationEmbed: { alias: 'action', embed: 'actions', cols: [...CITATION_COLS, 'date_lo', 'date_hi', 'occurred_on', 'date_kind'] },
    dateInterval: (row) => {
      const a = row.action;
      if (a && (a.date_lo || a.date_hi || a.occurred_on)) {
        return [a.date_lo ?? a.occurred_on ?? null, a.date_hi ?? a.occurred_on ?? null];
      }
      return [row.stated_on ?? null, row.stated_on ?? null];
    },
    hops: { action: { embed: 'actions', table: 'actions', revisioned: true, fields: ACTION_FIELDS } },
  },
  track_phases: {
    // Derived (II.4) — never appears in l2_revisions, so it cannot be rewound;
    // predicates push down as before and the release stamp covers it through
    // the publish boundary.
    table: 'track_phases',
    revisioned: false,
    fields: TRACK_PHASE_FIELDS,
    live: [],
    // deal scoping goes through tracks (no deal_id column on track_phases)
    dealEmbed: { alias: 'track', embed: 'tracks', column: 'deal_id' },
    spanBearing: false,
    boundaryInterval: true,
    selectCols: [
      'id',
      'track_id',
      'phase',
      'round',
      'start_action_id',
      'end_action_id',
      'start_lo',
      'start_hi',
      'end_lo',
      'end_hi',
      'certainty',
    ],
    citationEmbed: {
      alias: 'start_action',
      embed: 'actions!track_phases_start_action_id_fkey',
      cols: CITATION_COLS,
    },
    hops: { track: { embed: 'tracks', table: 'tracks', revisioned: true, fields: TRACK_FIELDS } },
  },
  deal_phases: {
    table: 'deal_phases',
    revisioned: false,
    fields: DEAL_PHASE_FIELDS,
    live: [],
    dealColumn: 'deal_id',
    spanBearing: false,
    boundaryInterval: true,
    selectCols: [
      'id',
      'deal_id',
      'phase',
      'start_action_id',
      'end_action_id',
      'start_lo',
      'start_hi',
      'end_lo',
      'end_hi',
      'certainty',
    ],
    citationEmbed: {
      alias: 'start_action',
      embed: 'actions!deal_phases_start_action_id_fkey',
      cols: CITATION_COLS,
    },
    hops: {},
  },
};

/* ------------------------------ value encoding ---------------------------- */

function encodeValue(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return encodeURIComponent(String(v));
}

/** PostgREST `in.("a","b")` — each element quoted, embedded quotes escaped. */
function encodeInList(values) {
  const parts = values.map((v) => {
    const s = String(v).replace(/"/g, '\\"');
    return `"${encodeURIComponent(s)}"`;
  });
  return `in.(${parts.join(',')})`;
}

/* --------------------------- predicate compilation ------------------------ */

class QueryCompileError extends Error {
  constructor(message, path) {
    super(message);
    this.name = 'QueryCompileError';
    this.path = path || null;
  }
}

/** Resolve `field` (possibly dotted or attrs.*) against a source. */
function resolveField(sourceKey, field, path) {
  const src = SOURCES[sourceKey];
  if (!src) throw new QueryCompileError(`unknown source "${sourceKey}"`, path);

  if (field.startsWith('attrs.')) {
    const key = field.slice('attrs.'.length);
    if (!/^[a-z][a-z0-9_]*$/.test(key)) {
      throw new QueryCompileError(`attrs key "${key}" is not a registry-shaped key`, path);
    }
    if (!src.fields.attrs) throw new QueryCompileError(`source "${sourceKey}" has no attrs column`, path);
    return { column: `attrs->>${key}`, type: T.text, embed: null, local: true };
  }

  const dot = field.indexOf('.');
  if (dot === -1) {
    const type = src.fields[field];
    if (!type) {
      throw new QueryCompileError(
        `field "${field}" is not queryable on source "${sourceKey}" (allowed: ${Object.keys(src.fields).join(', ')})`,
        path
      );
    }
    return { column: field, type, embed: null, local: true };
  }

  const alias = field.slice(0, dot);
  const rest = field.slice(dot + 1);
  const hop = src.hops[alias];
  if (!hop) {
    throw new QueryCompileError(
      `dotted path "${field}" is not a known single FK hop from "${sourceKey}" (allowed: ${Object.keys(src.hops).join(', ') || 'none'})`,
      path
    );
  }
  if (rest.includes('.')) {
    throw new QueryCompileError(`dotted path "${field}" crosses more than one hop — the IR allows exactly one`, path);
  }
  const type = hop.fields[rest];
  if (!type) {
    throw new QueryCompileError(`field "${rest}" is not queryable on hop "${alias}" of "${sourceKey}"`, path);
  }
  // PostgREST filters on an embed use the embed's *alias* as the prefix.
  return {
    column: `${alias}.${rest}`,
    hopColumn: rest,
    type,
    embed: { alias, target: hop.embed, table: hop.table || hop.embed, revisioned: Boolean(hop.revisioned) },
    local: false,
  };
}

/**
 * Compile one IR predicate to a PostgREST filter param.
 * @returns {{param: string, embed: object|null}}
 */
function compilePredicate(sourceKey, predicate, path) {
  const { column, type, embed } = resolveField(sourceKey, predicate.field, path);
  const op = predicate.op;
  let filter;
  switch (op) {
    case 'eq':
      filter = `eq.${encodeValue(predicate.value)}`;
      break;
    case 'in':
      filter = encodeInList(predicate.value);
      break;
    case 'gte':
      filter = `gte.${encodeValue(predicate.value)}`;
      break;
    case 'lte':
      filter = `lte.${encodeValue(predicate.value)}`;
      break;
    case 'contains':
      if (type === T.array) {
        // array containment — the registry-typed reading of `contains` on
        // conditioned_on[] and friends.
        filter = `cs.%7B${encodeValue(predicate.value)}%7D`;
      } else if (type === T.text) {
        filter = `ilike.*${encodeValue(predicate.value)}*`;
      } else {
        throw new QueryCompileError(`op "contains" is not defined for ${type} field "${predicate.field}"`, path);
      }
      break;
    case 'exists':
      filter = 'not.is.null';
      break;
    case 'absent':
      filter = 'is.null';
      break;
    default:
      throw new QueryCompileError(`unsupported op "${op}"`, path);
  }
  return { param: `${column}=${filter}`, embed };
}

/* ---------------------------- selector compilation ------------------------ */

/**
 * Compile an IR selector into a single PostgREST query string.
 *
 * @param {object} selector {source, where?}
 * @param {object} [opts]
 * @param {string[]} [opts.dealIds] restrict to these deals (per-deal bounding)
 * @param {string[]} [opts.trackIds]
 * @param {string} [opts.path] IR path for error messages
 * @param {number} [opts.limit] PostgREST `limit`
 * @param {string} [opts.order]
 * @param {string[]} [opts.extraParams]
 * @returns {{table: string, query: string, source: string}}
 */
function compileSelector(selector, opts = {}) {
  const sourceKey = selector.source;
  const src = SOURCES[sourceKey];
  if (!src) throw new QueryCompileError(`unknown source "${sourceKey}"`, opts.path);

  // As-of mode (a pinned release over a revisioned source): only
  // immutable-at-rest predicates may be pushed into the fetch. Everything else
  // is DEFERRED and evaluated against the rewound row (see select.js).
  const asOf = Boolean(opts.asOf) && src.revisioned !== false;
  const deferred = [];

  const params = [];
  const embeds = new Map(); // alias -> {target, inner}

  // Citation / date embed (always present for non-span-bearing sources).
  if (src.citationEmbed) {
    embeds.set(src.citationEmbed.alias, {
      target: src.citationEmbed.embed,
      cols: src.citationEmbed.cols,
      inner: false,
    });
  }
  // Deal scoping through an embed (track_phases → tracks).
  if (src.dealEmbed) {
    embeds.set(src.dealEmbed.alias, { target: src.dealEmbed.embed, cols: Object.keys(TRACK_FIELDS), inner: true });
  }

  for (const [i, p] of (selector.where || []).entries()) {
    const path = `${opts.path || ''}/where/${i}`;
    const resolved = resolveField(sourceKey, p.field, path);
    const table = resolved.embed ? resolved.embed.table : src.table;
    const column = resolved.embed ? resolved.hopColumn : resolved.column;
    // attrs->>x is per-type registry data — always revisable, never pushed as-of.
    const pushable =
      !asOf ||
      (!String(column).includes('->>') &&
        isImmutableColumn(table, column) &&
        (!resolved.embed || resolved.embed.revisioned !== false));

    if (!pushable) {
      deferred.push({ predicate: p, resolved, path });
      if (resolved.embed) {
        // The hop rows must come back UNFILTERED so they can be rewound and the
        // EXISTS re-evaluated as-of; `*` because the rewind needs the whole row.
        const existing = embeds.get(resolved.embed.alias);
        embeds.set(resolved.embed.alias, {
          target: resolved.embed.target,
          table: resolved.embed.table,
          cols: ['*'],
          inner: false,
          rewind: resolved.embed.revisioned !== false,
          deferredHop: true,
          ...(existing ? { citation: existing.citation } : {}),
        });
      }
      continue;
    }

    const { param, embed } = compilePredicate(sourceKey, p, path);
    params.push(param);
    if (embed) {
      const existing = embeds.get(embed.alias);
      // A filter on an embed makes it `!inner` — that IS the EXISTS semantics.
      embeds.set(embed.alias, {
        target: embed.target,
        table: embed.table,
        cols: existing && existing.deferredHop ? ['*'] : existing ? existing.cols : ['id'],
        inner: !(existing && existing.deferredHop),
        ...(existing && existing.deferredHop ? { rewind: existing.rewind, deferredHop: true } : {}),
      });
    }
  }

  // Supersession is revisable too: under a pinned release it is evaluated
  // against the rewound row, not pushed at live state.
  if (!asOf) for (const f of src.live) params.push(f);

  if (opts.dealIds && opts.dealIds.length) {
    if (src.dealColumn) {
      params.push(`${src.dealColumn}=${encodeInList(opts.dealIds)}`);
    } else if (src.dealEmbed) {
      params.push(`${src.dealEmbed.alias}.${src.dealEmbed.column}=${encodeInList(opts.dealIds)}`);
      const e = embeds.get(src.dealEmbed.alias);
      embeds.set(src.dealEmbed.alias, { ...e, inner: true });
    }
  }
  // actions.track_id is rebuilt by R7 on every resolve — mutable, so under
  // as-of it is filtered after the rewind (deferred), never pushed.
  if (opts.trackIds && opts.trackIds.length && src.trackColumn && !asOf) {
    params.push(`${src.trackColumn}=${encodeInList(opts.trackIds)}`);
  }
  if (opts.trackIds && opts.trackIds.length && sourceKey === 'track_phases') {
    params.push(`track_id=${encodeInList(opts.trackIds)}`);
  }

  // select= clause: local cols + embeds
  const selectParts = [...src.selectCols];
  if (asOf) for (const c of supersedeColumnsFor(src)) if (!selectParts.includes(c)) selectParts.push(c);
  for (const [alias, e] of embeds) {
    // `target` may already name a disambiguating FK constraint (two FKs from
    // track_phases/deal_phases to actions); `!inner` appends after it, exactly
    // as lib/mapping/apply-rest.js does for event_references.
    const spec = e.inner ? `${e.target}!inner` : e.target;
    const cols = (e.cols && e.cols.length ? e.cols : ['id']).join(',');
    selectParts.push(`${alias}:${spec}(${cols})`);
  }
  params.unshift(`select=${selectParts.join(',')}`);

  if (opts.order) params.push(`order=${opts.order}`);
  if (opts.limit) params.push(`limit=${opts.limit}`);
  for (const p of opts.extraParams || []) params.push(p);

  return {
    table: src.table,
    query: params.join('&'),
    source: sourceKey,
    as_of: asOf,
    // Predicates the caller MUST apply after rewinding (empty at live head).
    deferred,
    // Hop aliases whose embedded rows need rewinding before the EXISTS test.
    deferredHops: [...embeds.entries()]
      .filter(([, e]) => e.deferredHop)
      .map(([alias, e]) => ({ alias, table: e.table, rewind: Boolean(e.rewind) })),
    deferredLive: asOf ? src.live.slice() : [],
  };
}

/* ------------------------------ row shaping ------------------------------- */

/** The span-bearing row a result row cites (itself, or its embedded action). */
function citationRowFor(sourceKey, row) {
  const src = SOURCES[sourceKey];
  if (src.spanBearing) return { row, borrowedFrom: null };
  const alias = src.citationEmbed && src.citationEmbed.alias;
  const embedded = alias ? row[alias] : null;
  const one = Array.isArray(embedded) ? embedded[0] : embedded;
  return { row: one || null, borrowedFrom: alias ? `${sourceKey}.${alias}` : null };
}

/**
 * [lo, hi] date bounds for a row under this source, honouring `anchor` for the
 * boundary-interval sources (III.0: track_phases/deal_phases pick the interval
 * via anchor; point-dated sources use [date_lo, date_hi]).
 */
function rowDateBounds(sourceKey, row, anchor) {
  const src = SOURCES[sourceKey];
  if (src.boundaryInterval) {
    const a = anchor === 'end' ? 'end' : 'start';
    return [row[`${a}_lo`] ?? null, row[`${a}_hi`] ?? null];
  }
  return src.dateInterval(row);
}

/** Deal id for a row under this source (through the tracks embed when needed). */
function rowDealId(sourceKey, row) {
  const src = SOURCES[sourceKey];
  if (src.dealColumn) return row[src.dealColumn] ?? null;
  if (src.dealEmbed) {
    const e = row[src.dealEmbed.alias];
    const one = Array.isArray(e) ? e[0] : e;
    return one ? one[src.dealEmbed.column] ?? null : null;
  }
  return null;
}

/** Track id for a row (level=track grouping). */
function rowTrackId(sourceKey, row) {
  if (sourceKey === 'track_phases') return row.track_id ?? null;
  if (sourceKey === 'actions') return row.track_id ?? null;
  const a = row.action;
  const one = Array.isArray(a) ? a[0] : a;
  if (one && one.track_id) return one.track_id;
  return null;
}

/** The owning action id, when the row is not itself an action. */
function rowActionId(sourceKey, row) {
  if (sourceKey === 'actions') return row.id ?? null;
  if (sourceKey === 'positions' || sourceKey === 'postures') return row.action_id ?? null;
  if (sourceKey === 'track_phases' || sourceKey === 'deal_phases') return row.start_action_id ?? null;
  return null;
}

module.exports = {
  SOURCES,
  CITATION_COLS,
  IMMUTABLE_AT_REST,
  supersedeColumnsFor,
  isImmutableColumn,
  QueryCompileError,
  encodeValue,
  encodeInList,
  resolveField,
  compilePredicate,
  compileSelector,
  citationRowFor,
  rowDateBounds,
  rowDealId,
  rowTrackId,
  rowActionId,
};
