#!/usr/bin/env node
'use strict';

const { checkPackage } = require('../src/index.js');

function usage() {
  console.log('Usage: expo-plugin-packcheck [package-directory] [--json]');
}

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  usage();
  process.exit(0);
}
const unknown = args.filter(arg => arg.startsWith('-') && arg !== '--json');
const paths = args.filter(arg => !arg.startsWith('-'));
if (unknown.length || paths.length > 1) {
  usage();
  process.exit(2);
}
const result = checkPackage(paths[0]);
if (args.includes('--json')) {
  console.log(JSON.stringify(result, null, 2));
} else {
  const label = [result.name, result.version].filter(Boolean).join('@') || 'package';
  console.log(`${label}: checked ${result.files} packed files${result.entry ? ` (entry: ${result.entry})` : ''}`);
  for (const warning of result.warnings) console.warn(`warning ${warning.code}: ${warning.message}`);
  for (const error of result.errors) console.error(`error ${error.code}: ${error.message}`);
  if (result.errors.length === 0) console.log('Expo plugin package check passed.');
}
process.exitCode = result.errors.length ? 1 : 0;
