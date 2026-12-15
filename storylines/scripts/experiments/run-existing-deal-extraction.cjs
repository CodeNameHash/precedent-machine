'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { createHash } = require('node:crypto');
const { prepareExistingDeal } = require('./prepare-existing-deal-extraction.cjs');
const { requestFor, validateResult } = require('./run-metsera-full-background.cjs');
const { buildSourceEventSkeletonRequest, validateSourceEventSkeleton } = require('./source-event-skeleton.cjs');
const { SETTINGS, buildArgs, saveExclusive } = require('./run-metsera-output-pilot.cjs');
const { createCodexCliTransport, parseCodexJsonLines } = require('../../lib/storylines/codex-cli-model-provider');
const { prepareRecordedComparison, readRecordedCall } = require('./read-existing-deal-extraction.cjs');
const { validateSourceDetailComparison, expandComparisonIssues } = require('./source-detail-comparison.cjs');
const { buildTargetedSourceRepairRequest, applyTargetedSourceRepair } = require('./targeted-source-repair.cjs');
const { buildRepairModelContext } = require('./targeted-source-repair-model-context.cjs');
const { validateCombinedOutput } = require('./metsera-combined-extraction.cjs');
const { batchRequest, validateBatchOutput } = require('./run-metsera-batch-diagnostic.cjs');
const hash = value => createHash('sha256').update(value).digest('hex');
const EXTRACTION_SETTINGS = Object.freeze({ ...SETTINGS, model: 'gpt-5.6-sol', reasoning: 'high' });

function prepareRequest(input,role,comparison=null,repair=null) {
  if(repair) {
    if(comparison||role!==`repair-${repair.originalCall?.role}`)throw Error('EXTRACTION_REPAIR_ROLE_INVALID');
    const original=readRecordedCall({...repair.originalCall,input});
    if(original.result_sha256!==repair.original_result_sha256)throw Error('EXTRACTION_REPAIR_TARGET_CHANGED');
    return {...buildTargetedSourceRepairRequest({original_output:original.expanded,source_request:original.request,
      allowed_targets:repair.allowed_targets,review_issues:repair.review_issues}),
      window_id:original.role,original_result_sha256:original.result_sha256};
  }
  const range=/^compare-(\d+)-(\d+)$/.exec(role);
  if(range) {
    const first=Number(range[1]),last=Number(range[2]);
    if(!comparison||!Number.isSafeInteger(first)||!Number.isSafeInteger(last)||first>last
      ||last>=input.source_units.length)throw Error('EXTRACTION_COMPARISON_RANGE_INVALID');
    return prepareRecordedComparison({input,outlineCall:comparison.outlineCall,detailCalls:comparison.detailCalls,
      includeOutlineScope:comparison.includeOutlineScope===true,
      includeUnresolvedReferences:comparison.includeUnresolvedReferences===true,
      owned_indices:Array.from({length:last-first+1},(_,i)=>first+i)});
  }
  if(comparison)throw Error('EXTRACTION_COMPARISON_ROLE_INVALID');
  if (role !== 'source-outline' && !input.windows.some(window => window.id === role)) throw Error('EXTRACTION_ROLE_INVALID');
  return role === 'source-outline'
    ? buildSourceEventSkeletonRequest(input, { expectedUnitCount: input.source_units.length })
    : requestFor(input, role);
}

async function run({ sourceDirectory, sourceLayout, baseline, outputDirectory, role, comparison=null, repair=null }) {
  const { input } = prepareExistingDeal({ sourceDirectory, sourceLayout, baseline });
  const runRoot = path.resolve('.extract-runs');
  const relative = path.relative(runRoot, outputDirectory);
  if (!path.isAbsolute(outputDirectory) || !relative || relative.startsWith('..') || path.isAbsolute(relative)) throw Error('OUTPUT_DIRECTORY_INVALID');
  for (let current = path.resolve(outputDirectory); current !== runRoot; current = path.dirname(current)) {
    if (fs.existsSync(current) && (!fs.lstatSync(current).isDirectory() || fs.lstatSync(current).isSymbolicLink())) throw Error('OUTPUT_DIRECTORY_INVALID');
  }
  const request = prepareRequest(input,role,comparison,repair);
  const compact=repair?.compact_context===true;
  const modelRequest=compact?buildRepairModelContext(request):request;
  const prompt = JSON.stringify(modelRequest);
  if (Buffer.byteLength(prompt) > EXTRACTION_SETTINGS.max_input_bytes) throw Error('EXTRACTION_INPUT_LIMIT');
  fs.mkdirSync(outputDirectory, { recursive: true, mode: 0o700 });
  const inputFile = path.join(outputDirectory, 'inputs.json');
  if (fs.existsSync(inputFile)) {
    if (fs.readFileSync(inputFile, 'utf8') !== JSON.stringify(input)) throw Error('SAVED_INPUT_CHANGED');
  } else saveExclusive(inputFile, input);
  const file = suffix => path.join(outputDirectory, role + suffix);
  saveExclusive(file('.reservation.json'), { authority: 'Approved combined product plan, existing-deal reuse test',
    request_sha256: hash(JSON.stringify(request)), source_inputs_sha256: hash(JSON.stringify(input)),
    ...(compact?{model_request_sha256:hash(prompt),model_input_scope:modelRequest.model_input_scope}:{}),
    started_at: new Date().toISOString(), fact_acceptance: false });
  saveExclusive(file('.request.json'), request);
  if(compact)saveExclusive(file('.model-request.json'),modelRequest);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'existing-deal-extraction-'));
  const finalFile = path.join(work, 'final-response.json');
  const command = path.resolve('.extract-runs/codex-cli/node_modules/.bin/codex');
  const args = buildArgs(work, finalFile, EXTRACTION_SETTINGS);
  const env = Object.fromEntries(['HOME', 'CODEX_HOME', 'PATH', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'LC_CTYPE',
    'USER', 'LOGNAME', 'SHELL', 'TERM', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME',
    'XDG_STATE_HOME', 'XDG_CACHE_HOME'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
  env.NO_COLOR = '1';
  saveExclusive(file('.invocation.json'), { command, args, settings: EXTRACTION_SETTINGS });
  process.stdout.write(`${JSON.stringify({ role, state: 'STARTED', input_bytes: Buffer.byteLength(prompt) })}\n`);
  const started = Date.now();
  try {
    const transport = await createCodexCliTransport()({ command, args, cwd: work, env, stdin: prompt,
      timeoutMs: EXTRACTION_SETTINGS.timeout_ms, maxStdoutBytes: EXTRACTION_SETTINGS.max_output_bytes,
      maxStderrBytes: EXTRACTION_SETTINGS.max_stderr_bytes });
    saveExclusive(file('.transport.json'), { ...transport, elapsed_ms: Date.now() - started });
    if (transport.exitCode !== 0) throw Error('EXTRACTION_CALL_FAILED');
    if (fs.statSync(finalFile).size > EXTRACTION_SETTINGS.max_output_bytes) throw Error('EXTRACTION_OUTPUT_LIMIT');
    const final = fs.readFileSync(finalFile, 'utf8'); saveExclusive(file('.final.txt'), final);
    const parsed = parseCodexJsonLines(transport.stdout, { nativeFinalState: 'PRESENT', nativeFinalResponse: final, nativeFinalRequired: true });
    saveExclusive(file('.parsed.json'), parsed);
    let checked;
    if (role === 'source-outline') {
      validateSourceEventSkeleton(parsed.output, input.source_units.length);
      checked = { outline: parsed.output, fact_acceptance: false };
    } else if(repair) {
      const repairInput=Object.fromEntries(['original_output','source_request','allowed_targets','review_issues'].map(key=>[key,request[key]]));
      const applied=applyTargetedSourceRepair(repairInput,parsed.output);
      checked={...applied,normalized:validateCombinedOutput(input,request.window_id,applied.expanded,batchRequest,validateBatchOutput),
        original_result_sha256:request.original_result_sha256};
    } else if(comparison) {
      const options={expectedUnitCount:input.source_units.length};
      checked=validateSourceDetailComparison(expandComparisonIssues(parsed.output,options),request,options);
    } else checked = validateResult(input, role, parsed.output, request);
    saveExclusive(file('.result.json'), { ...parsed, ...checked, elapsed_ms: Date.now() - started });
    return { role, state: 'STRUCTURALLY_VALID_NOT_ACCEPTED', elapsed_ms: Date.now() - started, usage: parsed.usage };
  } catch (error) {
    if (error.transportResult) saveExclusive(file('.failed-transport.json'), error.transportResult);
    if (!fs.existsSync(file('.final.txt')) && fs.existsSync(finalFile)
      && fs.statSync(finalFile).isFile() && fs.statSync(finalFile).size <= EXTRACTION_SETTINGS.max_output_bytes) {
      saveExclusive(file('.partial-final.txt'), fs.readFileSync(finalFile, 'utf8'));
    }
    saveExclusive(file('.failure.json'), { error: error.message, elapsed_ms: Date.now() - started }); throw error;
  }
}
if (require.main === module) {
  const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
  const [sourceDirectory, layoutFile, outputDirectory, role, comparisonFile] = process.argv.slice(2);
  run({ sourceDirectory: path.resolve(sourceDirectory), sourceLayout: read(layoutFile),
    baseline: read('.extract-runs/extraction-combined-20260913/inputs.json'),
    outputDirectory: path.resolve(outputDirectory), role,
    comparison:comparisonFile&&!role.startsWith('repair-')?read(comparisonFile):null,
    repair:comparisonFile&&role.startsWith('repair-')?read(comparisonFile):null })
    .then(result => process.stdout.write(`${JSON.stringify(result)}\n`))
    .catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
module.exports = { run, prepareRequest, EXTRACTION_SETTINGS };
