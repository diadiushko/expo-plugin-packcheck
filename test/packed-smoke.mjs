import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'packcheck-packed-'));

function npm(args, cwd) {
  const run = spawnSync('npm', args, {
    cwd,
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, npm_config_cache: path.join(temp, 'cache') }
  });
  assert.equal(run.status, 0, run.stderr || run.error?.message);
  return run.stdout.trim();
}

try {
  const archive = npm(['pack', '--json', '--ignore-scripts', '--dry-run=false', '--pack-destination', temp], root);
  const filename = JSON.parse(archive)[0].filename;
  const consumer = path.join(temp, 'consumer');
  fs.mkdirSync(consumer);
  npm(['install', '--offline', '--ignore-scripts', '--dry-run=false', '--no-audit', '--no-fund', '--prefix', consumer, path.join(temp, filename)], consumer);
  const installed = path.join(consumer, 'node_modules', 'expo-plugin-packcheck');
  const require = createRequire(import.meta.url);
  assert.equal(typeof require(installed).checkPackage, 'function');

  const fixture = path.join(temp, 'fixture');
  fs.mkdirSync(fixture);
  fs.writeFileSync(path.join(fixture, 'package.json'), JSON.stringify({ name: 'smoke-fixture', version: '1.0.0', files: ['app.plugin.js'] }));
  fs.writeFileSync(path.join(fixture, 'app.plugin.js'), 'module.exports = config => config;');
  const bin = path.join(installed, 'bin', 'expo-plugin-packcheck.js');
  const run = spawnSync(bin, [fixture, '--json'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout).errors, []);
  console.log('packed smoke passed');
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
