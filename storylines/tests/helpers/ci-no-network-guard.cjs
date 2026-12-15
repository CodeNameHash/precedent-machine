'use strict';

const childProcess = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const tls = require('node:tls');

const GUARD_SYMBOL = Symbol.for('deal-storylines.ciNoNetworkGuard');

if (process.env.CI === 'true' && !globalThis[GUARD_SYMBOL]) {
  const state = {
    active: process.env.CI === 'true',
    guardSymbol: GUARD_SYMBOL,
  };

  function fail(kind, detail) {
    throw new Error(`CI no-network guard blocked ${kind}: ${detail}`);
  }

  function wrapCommand(kind, original) {
    return function wrapped(command, ...args) {
      if (state.active) {
        const base = path.basename(String(command || ''));
        if (base === 'claude') fail(kind, 'claude model CLI');
      }
      return original.call(this, command, ...args);
    };
  }

  const blockedFetch = async function fetchGuard(input) {
    const target = typeof input === 'string' ? input : input && typeof input.url === 'string' ? input.url : String(input);
    fail('fetch', target);
  };

  const wrapConnect = (kind, original) => function wrappedConnect(...args) {
    if (state.active) {
      const first = args[0];
      const detail = first && typeof first === 'object'
        ? JSON.stringify({ host: first.host || null, port: first.port || null, path: first.path || null })
        : args.filter((value) => value != null).slice(0, 3).join(', ');
      fail(kind, detail);
    }
    return original.apply(this, args);
  };

  if (state.active) {
    globalThis.fetch = blockedFetch;
    net.connect = wrapConnect('net.connect', net.connect);
    net.createConnection = wrapConnect('net.createConnection', net.createConnection);
    net.Socket.prototype.connect = wrapConnect('net.Socket.connect', net.Socket.prototype.connect);
    tls.connect = wrapConnect('tls.connect', tls.connect);
    childProcess.spawn = wrapCommand('spawn', childProcess.spawn);
    childProcess.spawnSync = wrapCommand('spawnSync', childProcess.spawnSync);
    childProcess.execFile = wrapCommand('execFile', childProcess.execFile);
    childProcess.execFileSync = wrapCommand('execFileSync', childProcess.execFileSync);
  }

  globalThis[GUARD_SYMBOL] = state;
}
