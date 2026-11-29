'use strict';

const { isSeedOwner } = require('./seed-access');

// The research branch also runs processing, review and Sale Process. Only
// the designated owner's unspecialized landing page selects this workspace.
function shouldOpenResearchHome(pathname, search, sub, env = process.env) {
  if (pathname !== '/' || search || !isSeedOwner(sub, env)) return false;
  if (env.SEED_RESEARCH_DATABASE) return true;
  return /^[a-z0-9]{20}$/.test(env.SEED_RESEARCH_PROJECT_REF || '')
    && /^[a-f0-9]{64}$/.test(env.SEED_RESEARCH_SNAPSHOT_SHA256 || '');
}

module.exports = { shouldOpenResearchHome };
