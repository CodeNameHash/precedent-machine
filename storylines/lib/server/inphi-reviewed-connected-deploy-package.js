'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual: equal } = require('node:util');
const { contentId } = require('../storylines/phase0-analysis');

const DIRECTORY = 'server-data/inphi-reviewed-connected-private-20261028-v1';
const RECEIPT_SHA256 = '85af81fd19ba50c1b00724255fba4f4575dc50f3f4c71efb631320ff74b068a0';
const SOURCE_SHA256 = '8eab7ad130c805d156e4e6ec9251e03a0544c108bacce930e1e3de695264c73d';
const INSTALL_ID = 'inphi-reviewed-connected-private-install:52cf148f6034678e3e9e260792153fe958b5721c89f618382ab90e6ca3957596';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = code => { throw Error(`INPHI_PRIVATE_DEPLOY_PACKAGE_${code}`); };

function fileNames(directory, relative = '') {
  return fs.readdirSync(path.join(directory, relative), { withFileTypes: true }).flatMap(entry => {
    const name = path.posix.join(relative, entry.name);
    if (entry.isSymbolicLink()) fail('FILE_INVALID');
    return entry.isDirectory() ? fileNames(directory, name) : [name];
  });
}

function readFile(directory, name, expectedHash) {
  const file = path.join(directory, name);
  let stat;
  try { stat = fs.lstatSync(file); } catch { fail('FILE_INVALID'); }
  if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(file) !== file) fail('FILE_INVALID');
  const bytes = fs.readFileSync(file);
  if (sha(bytes) !== expectedHash) fail('FILE_HASH_CHANGED');
  return bytes;
}

function verifyInphiDeployPackage() {
  if (arguments.length) fail('ARGUMENTS_INVALID');
  const root = fs.realpathSync(require('../root').storylinesRoot());
  const directory = path.join(root, DIRECTORY);
  const receiptBytes = readFile(directory, 'install-receipt.json', RECEIPT_SHA256);
  let receipt;
  try { receipt = JSON.parse(receiptBytes); } catch { fail('RECEIPT_INVALID'); }
  const { install_id: installId, ...body } = receipt;
  if (installId !== INSTALL_ID || installId !== contentId('inphi-reviewed-connected-private-install', body)
    || receipt.production_enabled !== false || receipt.immutable !== true) fail('RECEIPT_INVALID');
  const expectedFiles = [...Object.keys(receipt.files), 'install-receipt.json',
    'source/local-source-bundle.json'].sort();
  if (!equal(fileNames(directory).sort(), expectedFiles)) fail('FILE_SET_INVALID');
  const bytes = {};
  for (const [name, expectedHash] of Object.entries(receipt.files)) bytes[name] = readFile(directory, name, expectedHash);
  readFile(directory, 'source/local-source-bundle.json', SOURCE_SHA256);
  let preview, basis, preparation, semantic_review, index;
  try {
    preview = JSON.parse(bytes[`${receipt.reading_revision}.json`]);
    basis = JSON.parse(bytes[`${receipt.reading_revision}.basis.json`]);
    const version = receipt.preparation_id.split(':')[1];
    preparation = JSON.parse(bytes[`${version}/preparation.json`]);
    semantic_review = JSON.parse(bytes[`${version}/semantic-review.json`]);
    index = JSON.parse(bytes[`${version}/search-index.json`]);
  } catch { fail('JSON_INVALID'); }
  return Object.freeze({ root, directory, receipt, preview, basis,
    search: { preparation, semantic_review, index } });
}

module.exports = { verifyInphiDeployPackage };
