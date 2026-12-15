// WP4 rule pack loader. Rules live at rules/<rule_name>.yaml, one per file.
// The loader parses, validates (lib/rules/validate.js), and rejects duplicate
// names. No rule logic lives in JS — the YAML is the rule.

const fs = require('fs');
const path = require('path');
const YAML = require('yaml');
const { validateRule } = require('./validate');

const DEFAULT_RULES_DIR = path.join(__dirname, '..', '..', 'rules');

/** Load and validate every rule in a directory. Returns rules sorted by name. */
function loadRulePack(dir = DEFAULT_RULES_DIR) {
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.yaml') || f.endsWith('.yml'))
    .sort();
  const rules = [];
  const seen = new Set();
  for (const file of files) {
    const rule = loadRuleFile(path.join(dir, file));
    if (seen.has(rule.name)) throw new Error(`duplicate rule name: ${rule.name}`);
    seen.add(rule.name);
    rules.push(rule);
  }
  return rules;
}

/** Load and validate a single rule file. */
function loadRuleFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const doc = YAML.parse(raw);
  const expectedName = path.basename(filePath).replace(/\.ya?ml$/, '');
  const bindings = validateRule(doc, expectedName);
  doc._bindings = [...bindings];
  doc._file = filePath;
  return doc;
}

module.exports = { loadRulePack, loadRuleFile, DEFAULT_RULES_DIR };
