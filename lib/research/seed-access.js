const { extractSessionCookie } = require('../auth/cookies');
const { DEFAULT_USERNAME } = require('../auth/credentials');
const { verifySessionToken } = require('../auth/session');

function isSeedOwner(sub, env = process.env) {
  const localFile = env.SEED_RESEARCH_DATABASE && !env.VERCEL && !env.SEED_RESEARCH_PROJECT_REF && !env.SEED_RESEARCH_SNAPSHOT_SHA256;
  const owner = env.SEED_RESEARCH_OWNER_SUB || (localFile && (env.AUTH_USERNAME || DEFAULT_USERNAME));
  return Boolean(sub && owner && owner === sub);
}

async function seedAccessStatus(req, env = process.env) {
  const token = extractSessionCookie(req.headers?.cookie);
  const session = await verifySessionToken(token, { secret: env.SESSION_SECRET });
  if (!session.valid) return 401;
  return isSeedOwner(session.claims.sub, env) ? 200 : 403;
}

module.exports = { isSeedOwner, seedAccessStatus };
