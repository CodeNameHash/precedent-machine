'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { prepareSemanticInputs, buildSemanticPackage } = require('../../lib/server/combined-semantic-retrieval');
const { createOpenAISemanticEmbeddingProvider, createFileSemanticEmbeddingJournal,
  assertSemanticEmbeddingAuthority } = require('../../lib/server/ordinary-analysis-semantic-embedding-provider');
const { evaluateSavedRetrieval } = require('./evaluate-combined-semantic.cjs');

function prepareRun({ index, cases }) {
  const input = prepareSemanticInputs(index);
  const sourceHash = createHash('sha256').update(JSON.stringify(index.background_passages
    .map(({ source_index, source_unit_id, text_sha256 }) => ({ source_index, source_unit_id, text_sha256 })))).digest('hex');
  if (cases.schema !== 'combined-meaning-retrieval-cases/1' || cases.index_id !== index.index_id
    || cases.source_units_sha256 !== sourceHash || !Array.isArray(cases.cases) || !cases.cases.length
    || new Set(cases.cases.map(row => row.id)).size !== cases.cases.length
    || cases.cases.some(row => typeof row.question !== 'string' || row.question.length < 3 || row.question.length > 512)) {
    throw Error('EVALUATION_CASES_INVALID');
  }
  for (const row of cases.cases) {
    for (const indices of [row.required_source_indices, row.required_related_source_indices || [], row.context_source_indices || []]) {
      if (!Array.isArray(indices) || new Set(indices).size !== indices.length
        || indices.some(n => !Number.isSafeInteger(n) || n < 0 || n >= index.background_passages.length)) throw Error('EVALUATION_CASES_INVALID');
    }
  }
  return { index_id: index.index_id, input_id: input.input_id, coverage: input.coverage,
    index_requests: Math.ceil(input.entries.length / 32), index_inputs: input.entries.length,
    index_input_bytes: input.entries.reduce((sum, row) => sum + Buffer.byteLength(row.text), 0),
    query_requests: 1, query_inputs: cases.cases.length,
    query_input_bytes: cases.cases.reduce((sum, row) => sum + Buffer.byteLength(row.question), 0),
    network_calls: 0 };
}

async function run({ index, cases, indexAuthority, queryAuthority, outputDirectory, credential }) {
  const preparation = prepareRun({ index, cases });
  indexAuthority = assertSemanticEmbeddingAuthority(indexAuthority);
  queryAuthority = assertSemanticEmbeddingAuthority(queryAuthority);
  if ([indexAuthority, queryAuthority].some(authority => Date.parse(authority.expires_at) <= Date.now())) {
    throw Error('RUN_AUTHORITY_EXPIRED');
  }
  if (indexAuthority.purpose !== 'INDEX_BUILD' || queryAuthority.purpose !== 'QUERY_ENCODING'
    || indexAuthority.encoder.provider !== 'vercel-ai-gateway'
    || indexAuthority.encoder.encoder_identity_digest !== queryAuthority.encoder.encoder_identity_digest
    || indexAuthority.package_version !== preparation.input_id || queryAuthority.package_version !== preparation.input_id
    || typeof credential !== 'string' || !credential || !path.isAbsolute(outputDirectory)) throw Error('RUN_CONFIG_INVALID');
  for (const [authority, prefix] of [[indexAuthority, 'index'], [queryAuthority, 'query']]) {
    if (authority.max_requests < preparation[`${prefix}_requests`]
      || authority.max_inputs < preparation[`${prefix}_inputs`]
      || authority.max_input_bytes < preparation[`${prefix}_input_bytes`]) throw Error('RUN_BUDGET_INSUFFICIENT');
  }
  fs.mkdirSync(outputDirectory, { mode: 0o700 });
  const save = (name, value) => fs.writeFileSync(path.join(outputDirectory, name), `${JSON.stringify(value)}\n`, { flag: 'wx', mode: 0o600 });
  save('preparation.json', preparation);
  const journal = createFileSemanticEmbeddingJournal({ filePath: path.join(outputDirectory, 'requests.jsonl') });
  const provider = authority => createOpenAISemanticEmbeddingProvider({ encoder: authority.encoder,
    authority, journal, apiKey: credential });
  const indexProvider = provider(indexAuthority);
  let batch = 0;
  const semanticPackage = await buildSemanticPackage({ index, provider: {
    encoder: indexProvider.encoder,
    async encode(inputs, options) {
      const result = await indexProvider.encode(inputs, options);
      save(`index-batch-${String(++batch).padStart(3, '0')}.json`, result);
      return result;
    } } });
  save('package.json', semanticPackage);
  const queryVectors = await provider(queryAuthority).encode(cases.cases.map(row => row.question), { purpose: 'QUERY_ENCODING' });
  save('query-vectors.json', queryVectors);
  const report = evaluateSavedRetrieval({ index, semanticPackage, cases, queryVectors });
  save('evaluation.json', report);
  return { outputDirectory, package_id: semanticPackage.package_id,
    results: report.results.map(row => ({ limit: row.limit_per_result_kind, ...row.summary })) };
}

if (require.main === module) {
  (async () => {
    const [mode, indexFile, casesFile, indexAuthorityFile, queryAuthorityFile, outputDirectory] = process.argv.slice(2);
    if (!['--prepare', '--execute'].includes(mode) || !indexFile || !casesFile) throw Error('Usage: --prepare INDEX CASES or --execute INDEX CASES INDEX_AUTHORITY QUERY_AUTHORITY NEW_ABSOLUTE_OUTPUT_DIRECTORY');
    const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
    const index = read(indexFile), cases = read(casesFile);
    const result = mode === '--prepare' ? prepareRun({ index, cases }) : await run({ index, cases,
      indexAuthority: read(indexAuthorityFile), queryAuthority: read(queryAuthorityFile), outputDirectory,
      credential: process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  })().catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
module.exports = { prepareRun, run };
