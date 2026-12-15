'use strict';

const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const store = require('../lib/server/deal-terms-package-store');

async function main(args = process.argv.slice(2)) {
  const [command, inputPath, ...extra] = args;
  if (!['install', 'select', 'update', 'rollback', 'inspect', 'current'].includes(command) || !inputPath || extra.length) {
    throw new Error('Usage: node scripts/install-deal-terms-package.cjs install|select|update|rollback|inspect|current INPUT.json');
  }
  const handle = await fs.open(inputPath, constants.O_RDONLY | constants.O_NOFOLLOW);
  let input;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > store.LIMITS.metadataBytes) throw new Error('DEAL_TERMS_INPUT_FILE_INVALID');
    input = JSON.parse(await handle.readFile('utf8'));
  } finally { await handle.close(); }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('DEAL_TERMS_INPUT_REQUIRED');
  if (command === 'install') return store.installDealTermsPackage(input);
  if (command === 'inspect') return store.inspectDealTermsPackage(input);
  if (command === 'current') return store.loadCurrentDealTermsPackage(input);
  return store.selectDealTermsPackage({ ...input, action: command === 'select' ? 'initial' : command });
}

if (require.main === module) main().then(result => process.stdout.write(`${JSON.stringify(result, null, 2)}\n`))
  .catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });

module.exports = { main };
