'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { registration } = require('../lib/server/registered-inphi-reviewed-connected-reading');
const { contentId } = require('../lib/storylines/phase0-analysis');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const DIRECTORY = 'server-data/inphi-compiled-reader-20261031';
const ORIGINAL = 'server-data/inphi-reviewed-connected-private-20261028-v1';

async function build() {
  process.env.VERCEL_ENV = 'preview';
  const { createDynamicInphiPrivateRuntimes, browserPreview } = require('../lib/server/inphi-dynamic-reading');
  const { legalAdviserSelections } = require('../lib/server/inphi-reader-presentation');
  const verified = require('../lib/server/inphi-reviewed-connected-deploy-package').verifyInphiDeployPackage();
  const { reading, selection } = createDynamicInphiPrivateRuntimes();
  const page = structuredClone(await reading.readPage(selection));
  page.preview.viewSelections.advisers.push(...legalAdviserSelections(page.preview.draft));
  const { processParticipantSelections, documentEventIds, chronologicalInphiDraft, lightweightInphiDraftTerms } = require('../lib/server/inphi-reader-presentation');
  page.preview.viewSelections.process.push(...processParticipantSelections(verified.preview.draft));
  page.preview.presentation.document_event_ids = documentEventIds(verified.preview.draft);
  page.preview.draft = chronologicalInphiDraft(page.preview.draft);
  page.preview.draft = lightweightInphiDraftTerms(page.preview.draft, verified.preview.draft);
  const common = { revision: registration.reading_revision, preview_id: registration.preview_id };
  const event_details = [];
  for (const event of verified.preview.draft.events) {
    const value = await reading.demand(selection, { ...common, mode: 'events', event_id: event.id });
    event_details.push(value.events[0].preparedDetail);
  }
  const source_paragraphs = [];
  for (let index = 0; index < verified.preview.sourceUnits.length; index++) {
    const value = await reading.demand(selection, { ...common, mode: 'background', index: String(index) });
    source_paragraphs.push(value.paragraph);
  }
  const sources = source_paragraphs.map((paragraph, index) => ({ index,
    source_unit_id: paragraph.source_unit_id, text: verified.preview.sourceUnits[index].text }));
  const data = { registration, binding: page.binding, preview: browserPreview(verified.preview),
    event_details, sources, source_paragraphs };
  const inputs = {};
  function inputFiles(relative = '') {
    for (const entry of fs.readdirSync(path.join(ORIGINAL, relative), { withFileTypes: true })) {
      const name = path.posix.join(relative, entry.name);
      if (entry.isSymbolicLink()) throw Error('INPHI_COMPILE_SYMLINK_REFUSED');
      if (entry.isDirectory()) inputFiles(name);
      else inputs[name] = sha(fs.readFileSync(path.join(ORIGINAL, name)));
    }
  }
  inputFiles();
  const output = path.resolve(DIRECTORY);
  fs.mkdirSync(output, { recursive: true });
  const files = {};
  for (const [name, value] of [['page.json', page], ['reading.json', data]]) {
    const bytes = Buffer.from(JSON.stringify(value) + '\n');
    fs.writeFileSync(path.join(output, name), bytes);
    files[name] = { sha256: sha(bytes), bytes: bytes.length };
  }
  const receipt = { schema: 'inphi-compiled-reader/1', registration_id: registration.registration_id,
    reading_revision: registration.reading_revision, inputs, files };
  const bytes = Buffer.from(JSON.stringify({ ...receipt,
    receipt_id: contentId('inphi-compiled-reader', receipt) }) + '\n');
  fs.writeFileSync(path.join(output, 'receipt.json'), bytes);
  fs.writeFileSync(path.resolve('server-data/inphi-compiled-reader-pin.json'),
    JSON.stringify({ receipt_sha256: sha(bytes) }) + '\n');
  console.log(JSON.stringify({ directory: DIRECTORY, receipt_sha256: sha(bytes), files }));
}

if (require.main === module) build().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { build };
