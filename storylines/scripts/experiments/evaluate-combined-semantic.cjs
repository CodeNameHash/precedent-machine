'use strict';

const fs = require('node:fs');
const { evaluateSemanticRetrieval } = require('../../lib/server/combined-semantic-evaluation');

function evaluateSavedRetrieval({ index, semanticPackage, cases, queryVectors }) {
  return { schema: 'combined-semantic-evaluation-report/1',
    index_id: index.index_id, package_id: semanticPackage.package_id,
    model: semanticPackage.encoder, network_calls: 0,
    results: [5, 10, 20].map(limit => {
      const report = evaluateSemanticRetrieval({ index, semanticPackage, cases, queryVectors, limit });
      const scored = report.cases.filter(row => row.required_evidence.passage_recall !== null);
      return { ...report, summary: {
        scored_cases: scored.length,
        mean_passage_recall: scored.length ? scored.reduce((sum, row) => sum + row.required_evidence.passage_recall, 0) / scored.length : null,
        complete_cases: scored.filter(row => row.required_evidence.all_required_passages_found).length,
        excluded_from_absence_scoring: report.cases.filter(row => row.required_evidence.passage_recall === null).map(row => row.case_id)
      } };
    }) };
}

if (require.main === module) {
  const files = process.argv.slice(2);
  if (files.length !== 4) {
    process.stderr.write('Usage: node evaluate-combined-semantic.cjs INDEX PACKAGE CASES QUERY_VECTORS\n');
    process.exitCode = 1;
  } else {
    try {
      const [index, semanticPackage, cases, queryVectors] = files.map(file => JSON.parse(fs.readFileSync(file, 'utf8')));
      process.stdout.write(`${JSON.stringify(evaluateSavedRetrieval({ index, semanticPackage, cases, queryVectors }), null, 2)}\n`);
    } catch (error) {
      process.stderr.write(`Evaluation refused: ${error.message}\n`);
      process.exitCode = 1;
    }
  }
}

module.exports = { evaluateSavedRetrieval };
