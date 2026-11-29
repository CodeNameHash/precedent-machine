#!/usr/bin/env node
'use strict';
// Entry point for the ordinary analysis service. The command is implemented in
// lib/server/ordinary-analysis-service-cli.js.
const { runCli } = require('../lib/server/ordinary-analysis-service-cli');

if (require.main === module) runCli();
