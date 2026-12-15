// Person -> entity affiliation resolution (WP6). "Brad Jacobs IS QXO":
// individuals acting for a deal entity roll up to that entity — their bids
// plot on the entity's price line, they filter with the entity, and they list
// under the entity as key people. Pure functions; tested in
// tests/ui-affiliation.test.js.
//
// Signals, in priority order:
//   1.  actor_relationships rows with relationship_type='affiliated_entity'
//   1b. organ-of-entity names ("Board (QXO)", "Redfin Board")
//   2.  role_notes possessive ("QXO's Chief Financial Officer")
//   3.  event co-occurrence (same side, one dominant entity)
//   4.  bidder-role-gated span mentions ("Mr. Krishna ... Rocket intended...")
// Unresolvable individuals stay standalone.
//
// Entity detection is owners-aware: names that OWN things in the corpus
// ("Novo Nordisk's legal counsel" implies Novo Nordisk is an entity) are
// promoted to entities even when they look like person names.

const CORP_SUFFIX_RE =
  /\b(inc|corp|corporation|co|company|ltd|llc|llp|lp|plc|sa|nv|ag|se|a\/s|group|holdings?|partners|capital|management|advisors|technologies|systems|bank|securities|nordisk|pharmaceuticals|therapeutics)\.?$/i;
const PSEUDONYM_RE = /^(party|company|bidder|sponsor|parent|strategic party)\s+[a-z0-9]{1,3}$/i;
const HONORIFIC_RE = /^(mr|ms|mrs|dr|prof)\.?\s/i;
const PERSON_NAME_RE = /^[A-Z][a-zA-Z.'-]+(\s+[A-Z]\.?)?\s+[A-Z][a-zA-Z.'-]+$/;
const POSSESSIVE_RE = /^(.{2,60}?)[’']s\s/;

/** Name-shape-only entity check (no corpus context). */
function isEntity(actor) {
  const name = (actor.canonical_name || '').trim();
  if (actor.is_pseudonym || PSEUDONYM_RE.test(name)) return true;
  if (CORP_SUFFIX_RE.test(name.replace(/,/g, ''))) return true;
  if (HONORIFIC_RE.test(name)) return false;
  // Multi-word Title Case without a corporate suffix reads as a person
  // ("Brad Jacobs"); single tokens ("Rocket", "Fenwick") read as entities.
  if (PERSON_NAME_RE.test(name)) return false;
  return true;
}

/**
 * Collect names that OWN things in the corpus: possessive role_notes,
 * possessive actor names, and known principals (pm_target / pm_acquirer).
 */
function collectOwnerNames(events, extraNames = []) {
  const owners = new Set();
  const add = (owner) => {
    const o = String(owner).trim().toLowerCase();
    if (o.length >= 3) owners.add(o);
  };
  for (const e of events) {
    for (const ea of e.event_actors || []) {
      if (ea.role_notes) {
        const m = POSSESSIVE_RE.exec(ea.role_notes);
        if (m) add(m[1]);
      }
      if (ea.actor) {
        const m = /^(.{2,60}?)[’']s\s/.exec(ea.actor.canonical_name || '');
        if (m) add(m[1]);
      }
    }
  }
  for (const n of extraNames) if (n) add(n);
  return owners;
}

/** Owners-aware entity check. HONORIFIC names stay people regardless. */
function isEntityWithOwners(actor, owners) {
  const name = (actor.canonical_name || '').trim();
  if (HONORIFIC_RE.test(name)) return false;
  if (isEntity(actor)) return true;
  const lower = name.toLowerCase();
  if (owners.has(lower)) return true;
  for (const o of owners) {
    if (o.length >= 4 && (o.startsWith(lower) || lower.startsWith(o))) return true;
  }
  return false;
}

/**
 * Display-merge key for advisor/counsel firm name variants:
 * "Paul, Weiss" == "Paul, Weiss, Rifkind, Wharton & Garrison LLP";
 * "Wachtell Lipton" == "Wachtell, Lipton, Rosen & Katz";
 * "Goldman Sachs" == "Goldman Sachs & Co. LLC".
 */
function firmKey(name) {
  const cleaned = String(name)
    .toLowerCase()
    .replace(/\b(llp|llc|l\.l\.p\.|lp|inc|co|corp|company|group|partners|international)\b\.?/g, '')
    .replace(/[.,&]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const toks = cleaned.split(' ').filter((t) => t.length > 1);
  return toks.slice(0, 2).join(' ') || cleaned;
}

/**
 * Resolve person->entity affiliations for a deal.
 * @param {Array} events events with event_actors(actor, role, role_notes)
 * @param {Array} relationships actor_relationships rows
 * @param {Object} actorsById optional id->actor map (for relationship names)
 * @param {{entityNames?: string[]}} opts known entity names (pm principals)
 * @returns {Map<string,string>} personActorId -> entityActorId
 */
function resolveAffiliations(events, relationships = [], actorsById = {}, opts = {}) {
  const owners = collectOwnerNames(events, opts.entityNames || []);
  const isEnt = (actor) => isEntityWithOwners(actor, owners);

  const actors = new Map(); // id -> actor
  const notesByActor = new Map(); // id -> Set(role_notes)
  const coOccur = new Map(); // personId -> Map(entityId -> count)

  for (const e of events) {
    const eas = (e.event_actors || []).filter((ea) => ea.actor);
    for (const ea of eas) {
      actors.set(ea.actor.id, ea.actor);
      if (ea.role_notes) {
        if (!notesByActor.has(ea.actor.id)) notesByActor.set(ea.actor.id, new Set());
        notesByActor.get(ea.actor.id).add(ea.role_notes);
      }
    }
    // co-occurrence: persons vs entities sharing the same side-ish role
    const persons = eas.filter((ea) => !isEnt(ea.actor));
    const entities = eas.filter((ea) => isEnt(ea.actor));
    for (const p of persons) {
      for (const ent of entities) {
        const sameSide =
          p.role === ent.role ||
          (p.role.startsWith('bidder') && ent.role.startsWith('bidder')) ||
          (p.role.startsWith('target') && ent.role.startsWith('target')) ||
          ['management', 'director', 'special_committee_member'].includes(p.role);
        if (!sameSide) continue;
        if (!coOccur.has(p.actor.id)) coOccur.set(p.actor.id, new Map());
        const m = coOccur.get(p.actor.id);
        m.set(ent.actor.id, (m.get(ent.actor.id) || 0) + 1);
      }
    }
  }
  for (const [id, a] of Object.entries(actorsById)) if (!actors.has(id)) actors.set(id, a);

  const entityList = [...actors.values()].filter((a) => isEnt(a));
  const resolved = new Map();

  // 1. explicit affiliated_entity relationships
  for (const r of relationships) {
    if (r.relationship_type !== 'affiliated_entity') continue;
    const a = actors.get(r.actor_a_id);
    const b = actors.get(r.actor_b_id);
    if (a && b && !isEnt(a) && isEnt(b)) resolved.set(a.id, b.id);
    else if (a && b && isEnt(a) && !isEnt(b)) resolved.set(b.id, a.id);
  }

  // 1b. organ-of-entity names act for the named entity
  for (const actor of actors.values()) {
    if (resolved.has(actor.id)) continue;
    const name = actor.canonical_name.trim();
    const m =
      /^(?:the )?board(?: of directors)?\s*\((.+)\)$/i.exec(name) ||
      /^(?:the )?board(?: of directors)? of\s+(.+)$/i.exec(name) ||
      /^(.+?)(?:'s|’s)?\s+board(?: of directors)?$/i.exec(name) ||
      /^(?:the )?special committee\s*\((.+)\)$/i.exec(name);
    if (!m) continue;
    const owner = m[1].trim().toLowerCase();
    const entity = entityList.find((ent) => {
      if (ent.id === actor.id) return false;
      const en = ent.canonical_name.toLowerCase();
      return en === owner || en.startsWith(owner) || owner.startsWith(en.split(/[\s,]/)[0].toLowerCase());
    });
    if (entity) resolved.set(actor.id, entity.id);
  }

  // 2. role_notes possessive ("QXO's Chief Financial Officer")
  for (const [actorId, notes] of notesByActor) {
    if (resolved.has(actorId)) continue;
    const actor = actors.get(actorId);
    if (!actor || isEnt(actor)) continue;
    for (const note of notes) {
      // "QXO's Chief Financial Officer" OR "the Chief Executive Officer of Rocket"
      const m = POSSESSIVE_RE.exec(note) || /\bof\s+([A-Z][\w.,&' -]{2,40})\s*$/.exec(note.trim());
      if (!m) continue;
      const owner = m[1].trim().toLowerCase();
      const entity = entityList.find((ent) => {
        const en = ent.canonical_name.toLowerCase();
        return en === owner || en.startsWith(owner) || owner.startsWith(en.split(/[\s,]/)[0]);
      });
      if (entity && entity.id !== actorId) {
        resolved.set(actorId, entity.id);
        break;
      }
    }
  }

  // 3. co-occurrence: exactly one dominant entity
  for (const [personId, counts] of coOccur) {
    if (resolved.has(personId)) continue;
    const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    if (ranked.length === 1 && ranked[0][1] >= 1) resolved.set(personId, ranked[0][0]);
    else if (ranked.length > 1 && ranked[0][1] >= 2 * ranked[1][1] && ranked[0][1] >= 2) {
      resolved.set(personId, ranked[0][0]);
    }
  }

  // 4. span mentions — gated to persons who carry a bidder role somewhere,
  //    which keeps target-side executives out of bidder lines.
  const buyerEntityIds = new Set();
  for (const e of events) {
    for (const ea of e.event_actors || []) {
      if (ea.actor && isEnt(ea.actor) && (ea.role === 'bidder' || ea.role.startsWith('bidder_'))) {
        buyerEntityIds.add(ea.actor.id);
      }
    }
  }
  const entityTokens = entityList
    .filter((ent) => buyerEntityIds.has(ent.id))
    .map((ent) => {
      const tok = ent.canonical_name.split(/[\s,]+/).find((w) => w.length > 3 && !/^(the|and)$/i.test(w));
      return ent.is_pseudonym || PSEUDONYM_RE.test(ent.canonical_name)
        ? { ent, token: ent.canonical_name }
        : tok
          ? { ent, token: tok }
          : null;
    })
    .filter(Boolean);
  const hasBidderRole = new Set();
  for (const e of events) {
    for (const ea of e.event_actors || []) {
      if (ea.actor && !isEnt(ea.actor) && (ea.role === 'bidder' || ea.role.startsWith('bidder_'))) {
        hasBidderRole.add(ea.actor.id);
      }
    }
  }
  const spanMentions = new Map();
  for (const e of events) {
    const span = e.verbatim_span || '';
    if (!span) continue;
    const mentioned = entityTokens.filter(({ token }) => span.includes(token));
    if (mentioned.length !== 1) continue;
    for (const ea of e.event_actors || []) {
      if (!ea.actor || isEnt(ea.actor) || resolved.has(ea.actor.id)) continue;
      if (!hasBidderRole.has(ea.actor.id)) continue;
      if (!spanMentions.has(ea.actor.id)) spanMentions.set(ea.actor.id, new Map());
      const m = spanMentions.get(ea.actor.id);
      m.set(mentioned[0].ent.id, (m.get(mentioned[0].ent.id) || 0) + 1);
    }
  }
  for (const [personId, counts] of spanMentions) {
    if (resolved.has(personId)) continue;
    const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
    if (ranked[0][1] >= 2 && (ranked.length === 1 || ranked[0][1] >= 2 * ranked[1][1])) {
      resolved.set(personId, ranked[0][0]);
    }
  }

  return resolved;
}

/**
 * Side attribution rubric (Parties tab): aggregate each actor's event_actors
 * roles; target_* + board/mgmt vote target, bidder_* + financing vote buyer;
 * affiliation overrides; conflicts flagged, never silently resolved.
 */
function attributeSides(events, affiliations = new Map()) {
  const tally = new Map();
  for (const e of events) {
    for (const ea of e.event_actors || []) {
      if (!ea.actor) continue;
      let rec = tally.get(ea.actor.id);
      if (!rec) {
        rec = { actor: ea.actor, target: 0, buyer: 0, other: 0, roles: new Set(), notes: new Set() };
        tally.set(ea.actor.id, rec);
      }
      rec.roles.add(ea.role);
      if (ea.role_notes) rec.notes.add(ea.role_notes);
      if (ea.role.startsWith('target') || ['director', 'special_committee_member', 'management'].includes(ea.role)) {
        rec.target += 1;
      } else if (ea.role.startsWith('bidder') || ea.role === 'financing_source') {
        rec.buyer += 1;
      } else if (ea.role === 'conflicts_counsel') {
        rec.target += 1; // engaged by the board in every seed instance
      } else {
        rec.other += 1;
      }
    }
  }

  const out = new Map();
  for (const [id, rec] of tally) {
    let side =
      rec.target === rec.buyer ? (rec.other >= rec.target ? 'other' : null) : rec.target > rec.buyer ? 'target' : 'buyer';
    let conflict = rec.target > 0 && rec.buyer > 0;
    const entityId = affiliations.get(id);
    if (entityId && tally.has(entityId)) {
      const ent = tally.get(entityId);
      const entSide = ent.buyer > ent.target ? 'buyer' : ent.target > ent.buyer ? 'target' : null;
      if (entSide) {
        if (side && side !== 'other' && side !== entSide) conflict = true;
        side = entSide;
      }
    }
    if (side === null) {
      side = 'other';
      conflict = true;
    }
    out.set(id, {
      actor: rec.actor,
      side,
      votes: { target: rec.target, buyer: rec.buyer, other: rec.other },
      conflict,
      roles: [...rec.roles],
      notes: [...rec.notes],
    });
  }
  return out;
}

module.exports = {
  isEntity,
  isEntityWithOwners,
  collectOwnerNames,
  firmKey,
  resolveAffiliations,
  attributeSides,
};
