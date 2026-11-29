const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { buildApprovalMetadata, resolveWithinRoot } = require('./programme-briefs');
const { buildFeatureSummary } = require('./programme-features');
const { summariseGeneratedArtifacts } = require('./programme-generated-summary');
const { validateGeneratedChildrenCompletion } = require('../../scripts/validate-programme-registers');

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

async function readJsonIfPresent(rootDir, relPath) {
  try {
    const text = await fs.readFile(resolveWithinRoot(rootDir, relPath), 'utf8');
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function listJsonFiles(rootDir, relDir) {
  try {
    const resolved = resolveWithinRoot(rootDir, relDir);
    const entries = await fs.readdir(resolved, { withFileTypes: true });
    const nested = await Promise.all(entries.map(async (entry) => {
      const childRel = path.join(relDir, entry.name);
      if (entry.isDirectory()) return listJsonFiles(rootDir, childRel);
      if (entry.isFile() && entry.name.endsWith('.json')) return [childRel];
      return [];
    }));
    return nested.flat();
  } catch {
    return [];
  }
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function strictGeneratedValidationError(rootDir, roadmap, workstreamId) {
  const sourceTarget = (roadmap.workstreams || []).find((row) => row.id === workstreamId);
  if (!sourceTarget?.generated_children) return null;
  const validationRoadmap = {
    ...clone(roadmap),
    workstreams: (roadmap.workstreams || [])
      .filter((row) => row.id === workstreamId || row.id.startsWith('DA-'))
      .map((row) => clone(row))
  };
  const target = validationRoadmap.workstreams.find((row) => row.id === workstreamId);
  target.status = 'complete';
  for (const child of target.children || []) child.status = 'complete';
  try {
    validateGeneratedChildrenCompletion(rootDir, validationRoadmap);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

async function buildProgrammePageProps(rootDir) {
  const proposalPath = resolveWithinRoot(rootDir, 'docs/reports/programme-change-proposal.json');
  const roadmap = await fs.readFile(path.join(rootDir, 'docs/core/ROADMAP.json'), 'utf8').then(JSON.parse);
  delete roadmap.dependency_rules;
  delete roadmap.status_values;
  delete roadmap.brief_review_values;
  delete roadmap.change_process;
  delete roadmap.decision_status_values;
  roadmap.roadmap_digest = sha256(await fs.readFile(resolveWithinRoot(rootDir, 'docs/core/ROADMAP.json')));
  const { approvalFlowsByWorkstream } = buildApprovalMetadata(rootDir, roadmap);
  const featureSummary = buildFeatureSummary(rootDir);
  const generatedEntries = await Promise.all((roadmap.workstreams || []).filter((row) => row.generated_children).map(async (row) => {
    const plan = await readJsonIfPresent(rootDir, row.generated_children.plan_path);
    const completion = await readJsonIfPresent(rootDir, row.generated_children.completion_evidence_path);
    const resultFiles = await listJsonFiles(rootDir, row.generated_children.result_root);
    const results = await Promise.all(resultFiles.map(async (relPath) => ({ path: relPath, value: await readJsonIfPresent(rootDir, relPath) })));
    const missing = [];
    if (!plan) missing.push(row.generated_children.plan_path);
    if (!completion) missing.push(row.generated_children.completion_evidence_path);
    if (!resultFiles.length) missing.push(row.generated_children.result_root);
    const validationError = strictGeneratedValidationError(rootDir, roadmap, row.id);
    return [row.id, summariseGeneratedArtifacts({
      plan,
      completion,
      results,
      resultCount: resultFiles.length,
      missing,
      nonTerminalOutcomes: row.generated_children.non_terminal_outcomes || [],
      terminalOutcomes: row.generated_children.terminal_outcomes || [],
      validatedReady: !validationError,
      validationError: missing.length ? null : validationError
    })];
  }));
  let savedProposal = null;
  let savedProposalStale = false;
  try {
    savedProposal = JSON.parse(await fs.readFile(proposalPath, 'utf8'));
    savedProposalStale = Boolean(savedProposal && savedProposal.based_on?.roadmap_digest !== roadmap.roadmap_digest);
  } catch {
    savedProposal = null;
    savedProposalStale = false;
  }
  const savedProposalDigest = savedProposal ? sha256(await fs.readFile(proposalPath)) : sha256(Buffer.alloc(0));
  const externalDependencies = Object.fromEntries(
    (roadmap.workstreams || [])
      .filter((workstream) => workstream.id?.startsWith('DA-') || workstream.lane === 'deal_terms_external')
      .map((workstream) => [workstream.id, {
        id: workstream.id,
        name: workstream.name,
        lane: workstream.lane,
        status: workstream.status,
        work_type: workstream.work_type,
        external_ref: workstream.external_ref
      }])
  );
  const roadmapForPage = {
    ...roadmap,
    workstreams: (roadmap.workstreams || [])
      .filter((workstream) => !(workstream.id?.startsWith('DA-') || workstream.lane === 'deal_terms_external'))
      .map((workstream) => {
        const pageWorkstream = { ...workstream };
        if (Array.isArray(workstream.children)) pageWorkstream.children = workstream.children.map((child) => {
          const { summary, ...childForPage } = child;
          return childForPage;
        });
        return pageWorkstream;
      }),
    external_dependencies: externalDependencies
  };
  return {
    roadmap: roadmapForPage,
    featureSummary,
    approvalFlowsByWorkstream,
    generated_summaries: Object.fromEntries(generatedEntries),
    savedProposal,
    savedProposalStale,
    savedProposalDigest
  };
}

module.exports = {
  buildProgrammePageProps
};
