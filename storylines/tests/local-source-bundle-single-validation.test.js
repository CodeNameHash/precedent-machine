'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');

const fixtureFile = process.env.STORYLINES_STRUCTURAL_BUNDLE_FIXTURE || path.resolve(__dirname,
  '../.extract-runs/metsera-phase2-disclosure-2_1-ranges/local-source-bundle.json');

test('one structural source load performs one complete shared-core document validation',
  { skip: !fixtureFile || !fs.existsSync(fixtureFile) }, () => {
    const releasedPath = require.resolve('../lib/storylines/released-shared-source-core');
    const localBundlePath = require.resolve('../lib/storylines/local-source-bundle');
    const profilePath = require.resolve('../lib/storylines/ordinary-source-structural-profile');
    delete require.cache[localBundlePath];
    delete require.cache[profilePath];
    const released = require(releasedPath);
    let validations = 0;
    const observedReleased = { ...released, projectDocument(...args) {
      validations += 1;
      return released.projectDocument(...args);
    } };
    const originalLoad = Module._load;
    Module._load = function load(request, parent, isMain) {
      const resolved = Module._resolveFilename(request, parent, isMain);
      if (resolved === releasedPath) return observedReleased;
      return originalLoad.call(this, request, parent, isMain);
    };
    let loadLocalSourceBundle;
    try {
      ({ loadLocalSourceBundle } = require(localBundlePath));
    } finally {
      Module._load = originalLoad;
    }
    const loaded = loadLocalSourceBundle({ directory: path.dirname(fixtureFile) });
    assert.equal(loaded.bundle.ordered_section.collection_version,
      'storylines-ordered-structural-range-collection/1.0.0');
    assert.equal(validations, 1);
  });
