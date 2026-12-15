'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { CATALOGUE } = require('../lib/server/ordinary-analysis-search-runtime');

const metsera = '.extract-runs/metsera-original-reviewed-narrative-recovery-20261018/narrative-input.json';
const parent = '.extract-runs/phase1c-preview-parent-v9.json';
const secureworks = '.extract-runs/secureworks-reviewed-search-20261017.json';
const available = [metsera, parent, secureworks].every(file => fs.existsSync(file));

test('saved inventory does not supply two eligible positive releases or a Metsera job binding',
  { skip: !available }, () => {
    const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    assert.equal(hash(parent), 'fe5170fca373c140db3a758bcaa99db3c942ae37bcfc070eddbef981316942b3');
    assert.equal(hash(secureworks), 'd408443018f207dfad1d86d8e412dcb4531953322386765e939271bc769e3ee9');
    const original = JSON.parse(fs.readFileSync(parent));
    const recovered = JSON.parse(fs.readFileSync(metsera));
    const other = JSON.parse(fs.readFileSync(secureworks)).result;
    assert.equal(recovered.storyline_release_id,
      'storyline-release:2a7148abfa7df30bddf0b3ce77e4084859fb386b03755749307667f5398900aa');
    assert.equal(recovered.analysis_snapshot_id, original.analysis_snapshot_id);
    assert.equal(recovered.facts.length, 3);
    assert.equal(other.read_scope.storyline_release_id,
      'storyline-release:93c1bdffd74247ae2d2a21e4d54ac22a72779189042b7d59b62287ea2dda50fa');
    assert.equal(other.facts.length, 0);
    assert.equal(other.negative_disclosures.length, 1);
    assert.equal(CATALOGUE.some(row => row.analysis_snapshot_id === recovered.analysis_snapshot_id
      && row.storyline_release_id === recovered.storyline_release_id), false);
    assert.equal(CATALOGUE.find(row => row.scope_key === 'metsera-pfizer-draft').lane, 'DRAFT');
  });
