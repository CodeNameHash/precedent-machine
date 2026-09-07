'use strict';

function invalid() { throw new Error('REVISION_LINEAGE_INVALID'); }

function revisionParents(revision) {
  if (!revision || typeof revision !== 'object' || Array.isArray(revision)) invalid();
  const singular = Object.hasOwn(revision, 'prior_revision_id');
  const plural = Object.hasOwn(revision, 'prior_revision_ids');
  if (singular && plural) invalid();
  if (!singular && !plural) return [];
  if (singular) {
    if (revision.prior_revision_id === null) return [];
    if (typeof revision.prior_revision_id !== 'string' || !revision.prior_revision_id) invalid();
    return [revision.prior_revision_id];
  }
  const parents = revision.prior_revision_ids;
  if (!Array.isArray(parents) || parents.length === 0
    || parents.some(id => typeof id !== 'string' || !id)
    || new Set(parents).size !== parents.length
    || JSON.stringify(parents) !== JSON.stringify([...parents].sort())) invalid();
  return parents;
}

function analyseRevisionLineage(revisions, candidateId) {
  if (!Array.isArray(revisions) || typeof candidateId !== 'string' || !candidateId) invalid();
  const rows = revisions.filter(row => row?.candidate_id === candidateId);
  const byId = new Map(rows.map(row => [row.revision_id, row]));
  if (rows.length === 0 || byId.size !== rows.length
    || rows.some(row => typeof row.revision_id !== 'string' || !row.revision_id)) invalid();
  const bases = [];
  const referenced = new Set();
  const parentsById = new Map();
  for (const row of rows) {
    const parents = revisionParents(row);
    parentsById.set(row.revision_id, parents);
    if (parents.length === 0) bases.push(row);
    for (const parentId of parents) {
      const parent = byId.get(parentId);
      if (!parent || parentId === row.revision_id) invalid();
      referenced.add(parentId);
    }
  }
  if (bases.length !== 1) invalid();
  const baseId = bases[0].revision_id;
  const resolved = new Set([baseId]);
  const visiting = new Set();
  const reachesBase = currentId => {
    if (resolved.has(currentId)) return true;
    if (visiting.has(currentId)) invalid();
    visiting.add(currentId);
    const parents = parentsById.get(currentId);
    if (!parents || parents.length === 0 || !parents.every(reachesBase)) invalid();
    visiting.delete(currentId);
    resolved.add(currentId);
    return true;
  };
  rows.forEach(row => reachesBase(row.revision_id));
  return { rows, bases, leaves: rows.filter(row => !referenced.has(row.revision_id)), parentsById };
}

function currentRevision(revisions, candidateId) {
  const { leaves } = analyseRevisionLineage(revisions, candidateId);
  return leaves.length === 1 ? leaves[0] : null;
}

module.exports = { revisionParents, analyseRevisionLineage, currentRevision };
