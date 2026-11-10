'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { prepareExistingDeal } = require('./prepare-existing-deal-extraction.cjs');
const { run } = require('./run-existing-deal-extraction.cjs');
const read = file => JSON.parse(fs.readFileSync(file));
const baseline = read('.extract-runs/extraction-combined-20260913/inputs.json');
const keys = process.argv.slice(2);
const tasks = [];
for (const key of keys) {
  if (!['2seventy', 'karuna', 'mirati', 'rayzebio'].includes(key)) throw Error('BMS_QUEUE_KEY_INVALID');
  const sourceDirectory = path.resolve(`.extract-runs/bms-${key}-source-20261110`);
  const sourceLayout = read(`.extract-runs/bms-${key}-source-layout-20261110.json`);
  const outputDirectory = path.resolve(`.extract-runs/bms-${key}-extraction-sol-20261110`);
  const { input } = prepareExistingDeal({ sourceDirectory, sourceLayout, baseline });
  for (const role of ['source-outline', ...input.windows.map(window => window.id)]) {
    if (fs.existsSync(path.join(outputDirectory, role + '.reservation.json'))) continue;
    tasks.push({ key, sourceDirectory, sourceLayout, outputDirectory, role });
  }
}
async function worker() {
  while (tasks.length) {
    const task = tasks.shift();
    if (fs.existsSync(path.join(task.outputDirectory, task.role + '.reservation.json'))) continue;
    try { console.log(JSON.stringify({ key: task.key, ...await run({ ...task, baseline }) })); }
    catch (error) { console.log(JSON.stringify({ key: task.key, role: task.role, error: error.message })); }
  }
}
Promise.all([worker(), worker()]).catch(error => { console.error(error); process.exitCode = 1; });
