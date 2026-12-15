'use strict';

const path = require('node:path');

const LABEL = 'com.bengoodchild.deal-storylines.ordinary-analysis-supervisor';

function fail(code) { throw new Error(`ORDINARY_ANALYSIS_SUPERVISOR_LAUNCH_AGENT_${code}`); }
function absoluteFile(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || value.length > 4096
    || /[\u0000-\u001f\u007f]/.test(value)) fail('PATH_INVALID');
  return value;
}
function escapeXml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&apos;');
}
function renderOrdinaryAnalysisSupervisorLaunchAgent({ node_executable: nodeExecutable,
  supervisor_script: supervisorScript, config_file: configFile,
  state_directory: stateDirectory } = {}) {
  const node = escapeXml(absoluteFile(nodeExecutable));
  const script = escapeXml(absoluteFile(supervisorScript));
  const config = escapeXml(absoluteFile(configFile));
  const state = absoluteFile(stateDirectory);
  const stdout = escapeXml(path.join(state, 'ordinary-analysis-supervisor.stdout.log'));
  const stderr = escapeXml(path.join(state, 'ordinary-analysis-supervisor.stderr.log'));
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${node}</string>
    <string>${script}</string>
    <string>--config</string>
    <string>${config}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ProcessType</key>
  <string>Background</string>
  <key>ThrottleInterval</key>
  <integer>30</integer>
  <key>Umask</key>
  <integer>63</integer>
  <key>StandardOutPath</key>
  <string>${stdout}</string>
  <key>StandardErrorPath</key>
  <string>${stderr}</string>
</dict>
</plist>
`;
}

module.exports = { LABEL, renderOrdinaryAnalysisSupervisorLaunchAgent };
