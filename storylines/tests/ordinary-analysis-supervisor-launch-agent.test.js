'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { LABEL, renderOrdinaryAnalysisSupervisorLaunchAgent }
  = require('../lib/server/ordinary-analysis-supervisor-launch-agent');

const input = Object.freeze({
  node_executable: '/opt/homebrew/bin/node',
  supervisor_script: '/Users/example/deal-storylines/scripts/run-ordinary-analysis-service-supervisor.js',
  config_file: '/Users/example/service/config.json',
  state_directory: '/Users/example/service/state'
});

test('renders one private LaunchAgent definition without secret-bearing environment', () => {
  const plist = renderOrdinaryAnalysisSupervisorLaunchAgent(input);
  assert.match(plist, new RegExp(`<string>${LABEL}</string>`));
  for (const argument of [input.node_executable, input.supervisor_script, '--config', input.config_file]) {
    assert.match(plist, new RegExp(`<string>${argument.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</string>`));
  }
  assert.doesNotMatch(plist, /EnvironmentVariables|SUPABASE|TOKEN|SECRET|PASSWORD/);
  assert.match(plist, /<key>ThrottleInterval<\/key>\s*<integer>30<\/integer>/);
  assert.match(plist, /<key>Umask<\/key>\s*<integer>63<\/integer>/);
  assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>/);
  assert.match(plist, /<key>KeepAlive<\/key>\s*<dict>\s*<key>SuccessfulExit<\/key>\s*<false\/>/);
});

test('macOS parser accepts the private LaunchAgent definition',
  { skip: process.platform !== 'darwin' }, t => {
  const plist = renderOrdinaryAnalysisSupervisorLaunchAgent(input);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'supervisor-launch-agent-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const filename = path.join(directory, `${LABEL}.plist`);
  fs.writeFileSync(filename, plist, { mode: 0o600, flag: 'wx' });
  assert.equal(fs.statSync(filename).mode & 0o777, 0o600);
  const checked = spawnSync('/usr/bin/plutil', ['-lint', '--', filename], { encoding: 'utf8' });
  assert.equal(checked.status, 0, checked.stderr || checked.stdout);
});

test('launch policy leaves deliberate stops to the existing supervisor', () => {
  const plist = renderOrdinaryAnalysisSupervisorLaunchAgent(input);
  assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>/);
  assert.match(plist, /<key>SuccessfulExit<\/key>\s*<false\/>/);
  assert.doesNotMatch(plist, /<key>KeepAlive<\/key>\s*<true\/>/);
  assert.doesNotMatch(plist, /rearm|resume|clear|STOPPED|SIGNAL/);
});

test('requires explicit absolute paths and escapes plist text', () => {
  for (const key of Object.keys(input)) {
    assert.throws(() => renderOrdinaryAnalysisSupervisorLaunchAgent({ ...input, [key]: 'relative' }),
      /LAUNCH_AGENT_PATH_INVALID/);
  }
  const plist = renderOrdinaryAnalysisSupervisorLaunchAgent({ ...input,
    config_file: '/Users/example/service/a&b<config>.json' });
  assert.match(plist, /a&amp;b&lt;config&gt;\.json/);
  assert.doesNotMatch(plist, /a&b<config>/);
});
