import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { checkPackage } = require('../src/index.js');
const cli = path.resolve('bin/expo-plugin-packcheck.js');

function fixture(files = {}, manifest = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'packcheck-fixture-'));
  const packageJson = {
    name: 'packcheck-fixture',
    version: '1.0.0',
    files: ['app.plugin.js', 'build'],
    ...manifest
  };
  fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify(packageJson));
  for (const [name, content] of Object.entries(files)) {
    const destination = path.join(directory, name);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, content);
  }
  return directory;
}

function inFixture(files, manifest, run) {
  const directory = fixture(files, manifest);
  try { run(directory); } finally { fs.rmSync(directory, { recursive: true, force: true }); }
}

test('accepts a packed plugin and its local dependency', () => {
  inFixture({
    'app.plugin.js': "module.exports = require('./build/plugin');",
    'build/plugin.js': "module.exports = require('./options.json');",
    'build/options.json': '{}'
  }, {}, directory => {
    const result = checkPackage(directory);
    assert.deepEqual(result.errors, []);
    assert.equal(result.entry, 'app.plugin.js');
    assert.ok(result.files >= 4);
  });
});

test('rejects an entry excluded from npm files', () => {
  inFixture({ 'app.plugin.js': 'module.exports = x => x;' }, { files: ['build'] }, directory => {
    assert.equal(checkPackage(directory).errors[0].code, 'ENTRY_NOT_PACKED');
  });
});

test('rejects a built file excluded from npm files', () => {
  inFixture({
    'app.plugin.js': "module.exports = require('./build/plugin');",
    'build/plugin.js': 'module.exports = x => x;'
  }, { files: ['app.plugin.js'] }, directory => {
    const result = checkPackage(directory);
    assert.equal(result.errors[0].code, 'IMPORT_NOT_PACKED');
    assert.equal(result.errors[0].target, './build/plugin');
    assert.match(result.errors[0].message, /exists locally but npm excludes it/);
  });
});

test('rejects a referenced file that was never built', () => {
  inFixture({ 'app.plugin.js': "module.exports = require('./build/plugin');" }, {}, directory => {
    const error = checkPackage(directory).errors[0];
    assert.equal(error.code, 'IMPORT_NOT_PACKED');
    assert.match(error.message, /build it before checking/);
  });
});

test('checks side-effect imports as well as re-exports', () => {
  inFixture({
    'app.plugin.js': "import './missing.js';\nexport { default } from './also-missing.js';"
  }, {}, directory => {
    assert.equal(checkPackage(directory).errors.filter(error => error.code === 'IMPORT_NOT_PACKED').length, 2);
  });
});

test('warns for a missing import handled by a fallback', () => {
  inFixture({
    'app.plugin.js': "module.exports = require('./build/getInfo');",
    'build/getInfo.js': "try { module.exports = require('./package.json'); } catch { module.exports = require('../package.json'); }"
  }, {}, directory => {
    const result = checkPackage(directory);
    assert.deepEqual(result.errors, []);
    assert.equal(result.warnings[0].code, 'GUARDED_IMPORT_NOT_PACKED');
    assert.equal(result.warnings[0].target, './package.json');
  });
});

test('checks main for a standalone plugin without app.plugin.js', () => {
  inFixture({
    'dist/index.js': "export { default } from './plugin.js';",
    'dist/plugin.js': 'export default config => config;'
  }, { files: ['dist'], main: './dist/index' }, directory => {
    const result = checkPackage(directory);
    assert.deepEqual(result.errors, []);
    assert.equal(result.entry, 'dist/index.js');
  });
});

test('ignores imports shown only in comments or strings', () => {
  inFixture({
    'app.plugin.js': `// require('./not-real')\nconst example = "require('./also-not-real')";\nmodule.exports = config => config;`
  }, {}, directory => {
    assert.deepEqual(checkPackage(directory).errors, []);
  });
});

test('reports errors and a nonzero exit in JSON mode', () => {
  inFixture({ 'app.plugin.js': "module.exports = require('./missing');" }, {}, directory => {
    const run = spawnSync(process.execPath, [cli, directory, '--json'], { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.equal(JSON.parse(run.stdout).errors[0].code, 'IMPORT_NOT_PACKED');
  });
});

test('reports an invalid manifest without crashing', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'packcheck-invalid-'));
  try {
    assert.equal(checkPackage(directory).errors[0].code, 'MANIFEST');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
