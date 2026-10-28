'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const hash = value => require('node:crypto').createHash('sha256').update(value).digest('hex');
const save = (file, value) => fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 });
async function execute(directory) {
  const manifestFile = path.join(directory, 'prepared.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile));
  const runtime = path.join(directory, 'runtime');
  const verify = () => {
    for (const [file, sha] of Object.entries(manifest.dependencies)) assert.equal(hash(fs.readFileSync(path.join(runtime, file))), sha, file);
    for (const item of manifest.packets) {
      assert.equal(hash(fs.readFileSync(item.file)), item.sha256);
      const packet = JSON.parse(fs.readFileSync(item.file));
      assert.equal(hash(JSON.stringify(packet.diagnostic.request)), item.request_sha256);
      assert.equal(packet.maximum_live_calls, 1); assert.equal(packet.retries, 0);
      assert.equal(hash(fs.readFileSync(packet.binary)), packet.binary_sha256);
      for (const [file, sha] of Object.entries(packet.original_files)) assert.equal(hash(fs.readFileSync(file)), sha, file);
    }
  };
  verify(); assert.equal(manifest.packets.length, 3);
  const prior = path.join(directory, 'execution');
  if (fs.existsSync(prior)) assert.deepEqual(fs.readdirSync(prior), ['authority.json'], 'Prior execution contains attempts');
  const output = path.join(directory, 'execution-v2'); fs.mkdirSync(output, { mode: 0o700 });
  save(path.join(output, 'authority.json'), { maximum_calls: 3, retries: 0, acceptance: false, publication: false,
    driver_sha256: hash(fs.readFileSync(__filename)), prepared_sha256: hash(fs.readFileSync(manifestFile)) });
  const gaps = [];
  for (const [name, start, end] of [['kcs-56', 339820, 339842], ['kcs-72', 354767, 354789]]) {
    const packet = JSON.parse(fs.readFileSync(path.join(directory, `${name}.json`)));
    const bundle = JSON.parse(fs.readFileSync(path.join(packet.source, 'local-source-bundle.json')));
    const bytes = Buffer.from(bundle.package_document.canonical_utf8_base64, 'base64');
    const segments = bundle.ordered_section.structural_segments.filter(s => s.start_byte >= start && s.end_byte <= end);
    let cursor = start;
    for (const segment of segments) {
      assert.equal(segment.start_byte, cursor); assert(['separator', 'furniture'].includes(segment.kind));
      assert.equal(hash(bytes.subarray(segment.start_byte, segment.end_byte)), segment.text_sha256); cursor = segment.end_byte;
    }
    assert.equal(cursor, end); assert.equal(end - start, 22);
    const text = bytes.subarray(start, end).toString();
    assert.equal(text, name === 'kcs-56' ? '\n57\nTable of Contents\n' : '\n60\nTable of Contents\n');
    gaps.push({ case_name: name, start_byte: start, end_byte: end, text, sha256: hash(bytes.subarray(start, end)), segments });
  }
  save(path.join(output, 'canonical-gap-proof.json'), gaps);
  const { createCodexCliModelProvider, createCodexCliTransport } = require(path.join(runtime, 'lib/storylines/codex-cli-model-provider'));
  const { createFileCodexCliResponseJournal } = require(path.join(runtime, 'lib/storylines/codex-cli-response-journal'));
  const { buildArgs } = require(path.join(runtime, 'scripts/experiments/run-metsera-output-pilot.cjs'));
  let calls = 0;
  for (const item of manifest.packets) {
    verify(); const packet = JSON.parse(fs.readFileSync(item.file));
    const caseDir = path.join(output, item.name); fs.mkdirSync(caseDir, { mode: 0o700 });
    save(path.join(caseDir, 'attempt.json'), { started_at: new Date().toISOString(), packet_sha256: item.sha256, request_sha256: item.request_sha256 });
    const transport = createCodexCliTransport(); let caseCalls = 0;
    const provider = createCodexCliModelProvider({ ...packet.settings, binaryPath: packet.binary,
      journal: createFileCodexCliResponseJournal({ directory: path.join(caseDir, 'journal'), maxResponseBytes: packet.settings.maxStdoutBytes }),
      transport: async options => {
        assert.equal(caseCalls++, 0); assert(calls++ < 3);
        const finalFile = options.args[options.args.indexOf('--output-last-message') + 1];
        const args = buildArgs(options.cwd, finalFile);
        assert(args.some(arg => arg.includes('request_max_retries=0,stream_max_retries=0')));
        save(path.join(caseDir, 'request.txt'), options.stdin);
        save(path.join(caseDir, 'invocation.json'), { args, stdin_sha256: hash(options.stdin) });
        try { const result = await transport({ ...options, args }); save(path.join(caseDir, 'transport.json'), result); return result; }
        catch (error) { save(path.join(caseDir, 'transport-failure.json'), { message: error.message, transport: error.transportResult || null }); throw error; }
        finally { if (fs.existsSync(finalFile)) save(path.join(caseDir, 'native-final.txt'), fs.readFileSync(finalFile, 'utf8')); }
      } });
    try { const response = await provider.complete(packet.diagnostic.request); save(path.join(caseDir, 'response.json'), response); }
    catch (error) { save(path.join(caseDir, 'failure.json'), { message: error.message, reference: error.codex_cli_failure_reference || null }); }
    console.log(JSON.stringify({ case: item.name, calls: caseCalls, completed: true }));
  }
  verify(); save(path.join(output, 'completed.json'), { calls, acceptance: false, publication: false });
}
module.exports = { execute };
if (require.main === module) execute(path.resolve(process.argv[2])).catch(error => { console.error(error.stack); process.exitCode = 1; });
