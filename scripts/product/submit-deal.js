#!/usr/bin/env node
'use strict';

// Submit a deal for intake on a deployment without the browser: the same
// calls the /review page makes, through the internal bearer token
// (lib/product/submit-deal.js). Claude's way in (Ben, 2026-12-16).
//
//   PRODUCT_INTERNAL_TOKEN=... PRODUCT_BASE_URL=https://<deployment> \
//     node scripts/product/submit-deal.js <sec exhibit url> [--wait] [--confirm-identity]
//       [--generation N] [--provider ANTHROPIC_API] [--base-url <url>] [--json]
//
// Exit codes: 0 submitted (and, with --wait, READY or stopped at identity
// review); 2 the run FAILED or the wait timed out; 1 a request failed;
// 64 bad arguments.

const { createBearerCaller, runLinks, submitDeal } = require('../../lib/product/submit-deal');

function usage(message) {
  if (message) console.error(message);
  console.error('usage: submit-deal.js <sec exhibit url> [--wait] [--confirm-identity] [--generation N] [--provider ID] [--base-url URL] [--timeout-minutes N] [--json]');
  process.exit(64);
}

function parseArgs(argv) {
  const args = { url: null, wait: false, confirmIdentity: false, generation: 0, provider: undefined, baseUrl: process.env.PRODUCT_BASE_URL || null, timeoutMinutes: 45, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--wait') args.wait = true;
    else if (arg === '--confirm-identity') args.confirmIdentity = true;
    else if (arg === '--generation') args.generation = Number.parseInt(argv[i += 1], 10);
    else if (arg === '--provider') args.provider = argv[i += 1];
    else if (arg === '--base-url') args.baseUrl = argv[i += 1];
    else if (arg === '--timeout-minutes') args.timeoutMinutes = Number(argv[i += 1]);
    else if (arg === '--json') args.json = true;
    else if (arg === '--help' || arg === '-h') usage();
    else if (!arg.startsWith('--') && !args.url) args.url = arg;
    else usage(`unknown argument ${arg}`);
  }
  return args;
}

(async () => {
  const args = parseArgs(process.argv.slice(2));
  if (!args.url) usage('an SEC exhibit URL is required');
  if (!args.baseUrl) usage('set PRODUCT_BASE_URL or pass --base-url');
  if (!process.env.PRODUCT_INTERNAL_TOKEN) usage('PRODUCT_INTERNAL_TOKEN is not set');
  if (args.provider !== undefined && !/^[A-Z][A-Z0-9_]+$/.test(args.provider || '')) usage('--provider needs a hosted provider id such as ANTHROPIC_API');
  if (!(args.timeoutMinutes > 0)) usage('--timeout-minutes must be positive');
  if (args.confirmIdentity) args.wait = true;

  const call = createBearerCaller({ baseUrl: args.baseUrl, token: process.env.PRODUCT_INTERNAL_TOKEN });
  const result = await submitDeal({
    call, url: args.url, generation: args.generation, provider: args.provider,
    wait: args.wait, confirmIdentity: args.confirmIdentity, timeoutMs: args.timeoutMinutes * 60 * 1000,
    log: args.json ? () => {} : (line) => console.log(line),
  });
  const links = runLinks(args.baseUrl, result.run_id);
  if (args.json) {
    console.log(JSON.stringify({ ...result, run: undefined, links }, null, 2));
  } else {
    console.log(`run:        ${result.run_id} ${result.status}${result.stage ? ` (${result.stage})` : ''}`);
    console.log(`status:     ${links.status}`);
    console.log(`review:     ${links.review}`);
    console.log(`provisions: ${links.provisions}`);
  }
  const failed = args.wait && result.status !== 'READY' && result.stage !== 'DOCUMENT_IDENTITY_REVIEW';
  process.exit(failed ? 2 : 0);
})().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
