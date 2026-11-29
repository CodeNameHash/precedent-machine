const fs = require('node:fs/promises');
const path = require('node:path');
const { authenticateReviewer } = require('../server/phase1b-review-route');

const PLAN_PATH = 'docs/core/PLAN.md';
const PREVIEW_ORIGIN = 'https://deal-storylines-phase-0-codenamehashs-projects.vercel.app';
const RESULT_PATH = '/storylines/admin/storyline-analysis';
// docs/core/PLAN.md records saved results as links to the standalone preview
// deployment, where this page was served at /admin/storyline-analysis. Both
// spellings are accepted when read; the href handed to the page is always
// this application's own route.
const RECORDED_RESULT_PATHS = [RESULT_PATH, '/admin/storyline-analysis'];

function valueAfter(label, source) {
  const lines = source.split('\n');
  const pattern = new RegExp(`^- ${label}:\\s*(.+)$`, 'i');
  const index = lines.findIndex((line) => pattern.test(line));
  if (index < 0) return null;
  const value = [lines[index].match(pattern)[1].trim()];
  for (let next = index + 1; next < lines.length && /^\s{2,}\S/.test(lines[next]); next += 1) {
    value.push(lines[next].trim());
  }
  return cleanInline(value.join(' '));
}

function sectionBetween(source, startPattern, endPattern) {
  const start = source.search(startPattern);
  if (start < 0) return '';
  const remainder = source.slice(start);
  const end = remainder.slice(1).search(endPattern);
  return end < 0 ? remainder : remainder.slice(0, end + 1);
}

function cleanInline(value) {
  return value.replace(/`/g, '').replace(/\s+/g, ' ').trim();
}

function parseTasks(body) {
  const tasks = [];
  for (const line of body.split('\n')) {
    const task = line.match(/^- \[([ xX])\] (.+)$/);
    if (task) {
      tasks.push({ complete: task[1].toLowerCase() === 'x', text: cleanInline(task[2]) });
      continue;
    }
    if (tasks.length && /^\s{6,}\S/.test(line)) {
      tasks[tasks.length - 1].text += ` ${cleanInline(line)}`;
    }
  }
  return tasks;
}

function parseExit(body) {
  const marker = body.indexOf('\nExit:');
  if (marker < 0) return [];
  const exitBody = body.slice(marker + 6);
  const bullets = [];
  let paragraph = '';
  for (const line of exitBody.split('\n')) {
    const bullet = line.match(/^- (.+)$/);
    if (bullet) {
      if (paragraph) bullets.push(cleanInline(paragraph));
      paragraph = bullet[1];
    } else if (line.trim()) {
      paragraph += ` ${line.trim()}`;
    }
  }
  if (paragraph) bullets.push(cleanInline(paragraph));
  return bullets;
}

function parsePhases(source) {
  const delivery = sectionBetween(source, /^## 7\. Delivery checklist$/m, /^## 8\./m);
  const matches = [...delivery.matchAll(/^### (Phase ([^\.]+)\. .+)$/gm)];
  return matches.map((match, index) => {
    const start = match.index;
    const end = matches[index + 1]?.index ?? delivery.length;
    const body = delivery.slice(start, end).trim();
    const title = cleanInline(match[1]);
    const deferred = /^Phase [^.]+\. Deferred:/i.test(title);
    const tasks = parseTasks(body).map(task => ({ ...task,
      state: task.complete ? 'complete' : deferred || /^DEFERRED:/i.test(task.text)
        ? 'deferred' : 'remaining' }));
    const activeTasks = tasks.filter(task => task.state !== 'deferred');
    const complete = activeTasks.length > 0 && activeTasks.every((task) => task.complete);
    const started = tasks.some((task) => task.complete)
      || /^Work status: In progress\s*$/m.test(body);
    return {
      id: `phase-${match[2].toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      label: `Phase ${match[2]}`,
      title,
      estimate: title.includes(',') ? title.slice(title.lastIndexOf(',') + 1).trim() : null,
      dependency: index === 0 ? 'None' : `Phase ${matches[index - 1][2]} exit`,
      tasks,
      exit: parseExit(body),
      state: deferred ? 'deferred' : complete ? 'complete' : started ? 'in_progress' : 'not_started'
    };
  });
}

function parseProductOutcomes(source) {
  const section = sectionBetween(source, /^## 1\. Product outcome$/m, /^## 2\./m);
  const numberedStart = section.indexOf('Every Deal Storylines internal-release feature');
  if (numberedStart < 0) return [];
  return [...section.slice(numberedStart).matchAll(/^\d+\. (.+)$/gm)].map((match) => cleanInline(match[1]));
}

function parseProductWorkOrder(source) {
  const body = sectionBetween(source, /^## Current product work order$/m, /^Execution view:$/m);
  const steps = [];
  for (const line of body.split('\n')) {
    const step = line.match(/^\d+\. (.+)$/);
    if (step) steps.push(cleanInline(step[1]));
    else if (steps.length && /^ {3}\S/.test(line)) {
      steps[steps.length - 1] += ` ${cleanInline(line)}`;
    }
  }
  return steps;
}

function savedResultHref(raw) {
  const absolute = /^https:/i.test(raw);
  if (!absolute && !RECORDED_RESULT_PATHS.some((recorded) => raw.startsWith(`${recorded}?`))) throw new Error('LAUNCH_PLAN_SAVED_RESULT_INVALID');
  let url;
  try { url = new URL(raw, PREVIEW_ORIGIN); } catch { throw new Error('LAUNCH_PLAN_SAVED_RESULT_INVALID'); }
  const keys = [...url.searchParams.keys()];
  const jobId = url.searchParams.get('job_id');
  if (url.origin !== PREVIEW_ORIGIN || !RECORDED_RESULT_PATHS.includes(url.pathname) || url.hash
    || url.username || url.password || keys.length !== 1 || keys[0] !== 'job_id'
    || !/^ordinary-analysis-job:[a-f0-9]{64}$/.test(jobId || '')) {
    throw new Error('LAUNCH_PLAN_SAVED_RESULT_INVALID');
  }
  return `${RESULT_PATH}?job_id=${encodeURIComponent(jobId)}`;
}

function parseSavedEvaluationResults(source) {
  const lines = source.split('\n').filter(line => /^- Saved evaluation results, no reruns:/i.test(line));
  if (lines.length === 0) return null;
  if (lines.length !== 1) throw new Error('LAUNCH_PLAN_SAVED_RESULT_INVALID');
  const body = lines[0].replace(/^- Saved evaluation results, no reruns:\s*/i, '');
  const linkPattern = /\[([^\]\r\n]+)\]\(([^)\s]+)\)/g;
  const items = [];
  let cursor = 0;
  for (const match of body.matchAll(linkPattern)) {
    const separator = body.slice(cursor, match.index);
    if ((separator !== '' && separator !== '; ') || !match[1].trim()
      || match[1] !== match[1].trim()) throw new Error('LAUNCH_PLAN_SAVED_RESULT_INVALID');
    items.push({ label: match[1], href: savedResultHref(match[2]) });
    cursor = match.index + match[0].length;
  }
  const remainder = body.slice(cursor);
  if (items.length !== 4 || new Set(items.map(item => item.href)).size !== 4
    || new Set(items.map(item => item.label)).size !== 4 || !/^\.\s+\S/.test(remainder)) {
    throw new Error('LAUNCH_PLAN_SAVED_RESULT_INVALID');
  }
  return { items, note: remainder.slice(2).trim() };
}

function parseLaunchPlan(source) {
  const phases = parsePhases(source);
  const taskCount = phases.reduce((sum, phase) => sum + phase.tasks.length, 0);
  const completeTaskCount = phases.reduce(
    (sum, phase) => sum + phase.tasks.filter((task) => task.complete).length,
    0
  );
  const deferredTaskCount = phases.reduce((sum, phase) => sum
    + phase.tasks.filter(task => task.state === 'deferred').length, 0);
  return {
    sourcePath: PLAN_PATH,
    date: valueAfter('Date', source) || source.match(/^Date:\s*(.+)$/m)?.[1] || null,
    status: valueAfter('Status', source) || source.match(/^Status:\s*(.+)$/m)?.[1] || null,
    reconciliation: valueAfter('Reconciliation', source),
    onlineChecklist: valueAfter('Online checklist', source),
    currentPhase: valueAfter('Current phase', source),
    forecast: valueAfter('Forecast', source),
    observedResult: valueAfter('Latest verified product result', source),
    extractionTestResult: valueAfter('Extraction test result', source),
    lastVerified: valueAfter('Last verified', source),
    savedEvaluationResults: parseSavedEvaluationResults(source),
    productWorkOrder: parseProductWorkOrder(source),
    phases,
    outcomes: parseProductOutcomes(source),
    counts: {
      phases: phases.length,
      completePhases: phases.filter((phase) => phase.state === 'complete').length,
      tasks: taskCount,
      completeTasks: completeTaskCount,
      activeTasks: taskCount - deferredTaskCount,
      remainingTasks: taskCount - deferredTaskCount - completeTaskCount,
      deferredTasks: deferredTaskCount
    }
  };
}

async function loadLaunchPlan(rootDir) {
  const source = await fs.readFile(path.join(rootDir, PLAN_PATH), 'utf8');
  return parseLaunchPlan(source);
}

async function getLaunchPlanServerSideProps(rootDir, env = process.env, method = 'GET', context = {}) {
  const { req, res } = context;
  if (res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Vary', 'Authorization');
  }
  if (!['GET', 'HEAD'].includes(method)) return { notFound: true };
  const visible = env.VERCEL_ENV !== 'production'
    && (env.NODE_ENV === 'development' || env.VERCEL_ENV === 'preview');
  if (!visible) return { notFound: true };
  if (!req || !res) return { notFound: true };
  try { authenticateReviewer(req, env); }
  catch {
    res.statusCode = 401;
    res.setHeader('WWW-Authenticate', 'Basic realm="Deal Storylines review", charset="UTF-8"');
    return { props: { plan: null, authenticationRequired: true } };
  }
  const plan = await loadLaunchPlan(rootDir);
  return { props: { plan } };
}

module.exports = { PLAN_PATH, getLaunchPlanServerSideProps, loadLaunchPlan, parseLaunchPlan,
  parseSavedEvaluationResults };
