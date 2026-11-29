'use strict';

// CommonJS entry points for review parity and tests compile project JSX and
// ES modules with the same SWC build as Next.
//
//   registerJsxLoader()                     .jsx files
//   registerJsxLoader({ projectEsm: true }) .jsx files, and any project .js
//                                           file (outside node_modules) that
//                                           is written as an ES module
//
// A project .js file with no top-level `import`/`export` statement keeps
// Node's own CommonJS loader. Registering twice is harmless.

const fs = require('node:fs');
const path = require('node:path');
const { transformSync } = require('next/dist/build/swc');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const ES_MODULE_SYNTAX = /(^|\n)\s*(import\s|export\s)/;
const SWC_OPTIONS = Object.freeze({
  jsc: { parser: { syntax: 'ecmascript', jsx: true }, transform: { react: { runtime: 'automatic' } } },
  module: { type: 'commonjs' },
});

function compile(module, filename, source) {
  const transformed = transformSync(source, { ...SWC_OPTIONS, filename });
  module._compile(transformed.code, filename);
}

let jsxRegistered = false;
let projectEsmRegistered = false;

function registerJsxLoader({ projectEsm = false } = {}) {
  if (!jsxRegistered) {
    require.extensions['.jsx'] = function compileJsx(module, filename) {
      compile(module, filename, fs.readFileSync(filename, 'utf8'));
    };
    jsxRegistered = true;
  }
  if (projectEsm && !projectEsmRegistered) {
    const plainJsLoader = require.extensions['.js'];
    require.extensions['.js'] = function compileProjectEsm(module, filename) {
      if (!filename.startsWith(PROJECT_ROOT + path.sep) || filename.includes(`${path.sep}node_modules${path.sep}`)) {
        return plainJsLoader(module, filename);
      }
      const source = fs.readFileSync(filename, 'utf8');
      if (!ES_MODULE_SYNTAX.test(source)) return plainJsLoader(module, filename);
      return compile(module, filename, source);
    };
    projectEsmRegistered = true;
  }
}

module.exports = { PROJECT_ROOT, registerJsxLoader };
