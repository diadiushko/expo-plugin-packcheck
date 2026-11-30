'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SOURCE_EXTENSIONS = ['.js', '.cjs', '.mjs', '.json', '.node'];
const IMPORT_PATTERN = /\b(?:require\s*\(\s*|import\s*\(\s*|import\s+[^'";]*?\s+from\s*|export\s+(?:\*|\{[^}]*\})\s+from\s*|import\s*)(['"])(\.{1,2}\/[^'"\n]+)\1/g;

function diagnostic(code, message, file, target) {
  const result = { code, message };
  if (file) result.file = file;
  if (target) result.target = target;
  return result;
}

function localCandidates(fromFile, specifier) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));
  if (base === '..' || base.startsWith('../') || path.posix.isAbsolute(base)) return null;
  const candidates = [base];
  if (!path.posix.extname(base)) {
    for (const ext of SOURCE_EXTENSIONS) candidates.push(base + ext);
    for (const ext of SOURCE_EXTENSIONS) candidates.push(path.posix.join(base, 'index' + ext));
  }
  return candidates;
}

function resolvePackedFile(fromFile, specifier, packedFiles) {
  return localCandidates(fromFile, specifier)?.find(candidate => packedFiles.has(candidate)) || null;
}

function localImports(source) {
  const imports = new Map();
  const codePositions = new Uint8Array(source.length);
  let state = 'code';
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    const next = source[i + 1];
    if (state === 'code') {
      if (char === '/' && next === '/') { state = 'line-comment'; i++; continue; }
      if (char === '/' && next === '*') { state = 'block-comment'; i++; continue; }
      if (char === "'" || char === '"' || char === '`') { state = char; continue; }
      codePositions[i] = 1;
    } else if (state === 'line-comment') {
      if (char === '\n') state = 'code';
    } else if (state === 'block-comment') {
      if (char === '*' && next === '/') { state = 'code'; i++; }
    } else if (char === '\\') {
      i++;
    } else if (char === state) {
      state = 'code';
    }
  }
  const guardedRanges = [];
  for (const match of source.matchAll(/\btry\b/g)) {
    if (!codePositions[match.index]) continue;
    let open = match.index + match[0].length;
    while (open < source.length && (!codePositions[open] || /\s/.test(source[open]))) open++;
    if (source[open] !== '{') continue;
    let depth = 0;
    let close = open;
    for (; close < source.length; close++) {
      if (!codePositions[close]) continue;
      if (source[close] === '{') depth++;
      if (source[close] === '}' && --depth === 0) break;
    }
    if (close === source.length) continue;
    let after = close + 1;
    while (after < source.length && (!codePositions[after] || /\s/.test(source[after]))) after++;
    if (codePositions[after] && /^catch\b/.test(source.slice(after))) guardedRanges.push([open, close]);
  }
  for (const match of source.matchAll(IMPORT_PATTERN)) {
    if (!codePositions[match.index]) continue;
    const guarded = guardedRanges.some(([start, end]) => start < match.index && match.index < end);
    imports.set(match[2], imports.has(match[2]) ? imports.get(match[2]) && guarded : guarded);
  }
  return imports;
}

function checkPackage(packageDir = process.cwd()) {
  const directory = path.resolve(packageDir);
  const result = { name: null, version: null, entry: null, files: 0, errors: [], warnings: [] };
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
  } catch (error) {
    result.errors.push(diagnostic('MANIFEST', `Cannot read package.json: ${error.message}`));
    return result;
  }
  result.name = manifest.name || null;
  result.version = manifest.version || null;

  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'expo-plugin-packcheck-'));
  let packed;
  try {
    packed = spawnSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts', '--cache', cache], {
      cwd: directory,
      encoding: 'utf8',
      timeout: 30000,
      maxBuffer: 8 * 1024 * 1024
    });
  } finally {
    fs.rmSync(cache, { recursive: true, force: true });
  }
  if (packed.error || packed.status !== 0) {
    const detail = packed.error?.message || packed.stderr?.trim() || `npm exited with ${packed.status}`;
    result.errors.push(diagnostic('NPM_PACK', `npm pack failed: ${detail}`));
    return result;
  }
  let fileList;
  try {
    const data = JSON.parse(packed.stdout);
    fileList = data[0].files.map(file => file.path.replaceAll('\\', '/'));
  } catch (error) {
    result.errors.push(diagnostic('NPM_OUTPUT', `Cannot read npm pack file list: ${error.message}`));
    return result;
  }
  const packedFiles = new Set(fileList);
  result.files = packedFiles.size;

  const hasPluginSource = fs.existsSync(path.join(directory, 'app.plugin.js'));
  const declaredEntry = hasPluginSource ? 'app.plugin.js' : typeof manifest.main === 'string' ? manifest.main.replace(/^\.\//, '') : null;
  const entry = declaredEntry && !hasPluginSource
    ? resolvePackedFile('package.json', './' + declaredEntry, packedFiles) || declaredEntry
    : declaredEntry;
  result.entry = entry;
  if (!entry) {
    result.errors.push(diagnostic('NO_ENTRY', 'No app.plugin.js or package.json main entry was found.'));
    return result;
  }
  if (!packedFiles.has(entry)) {
    result.errors.push(diagnostic('ENTRY_NOT_PACKED', `${entry} is missing from the npm package.`, entry));
    return result;
  }

  const seen = new Set();
  const pending = [entry];
  while (pending.length) {
    const file = pending.pop();
    if (seen.has(file) || !/\.(?:js|cjs|mjs)$/.test(file)) continue;
    seen.add(file);
    let source;
    try {
      source = fs.readFileSync(path.join(directory, file), 'utf8');
    } catch (error) {
      result.errors.push(diagnostic('FILE_UNREADABLE', `Cannot read packed file ${file}: ${error.message}`, file));
      continue;
    }
    for (const [specifier, guarded] of localImports(source)) {
      const target = resolvePackedFile(file, specifier, packedFiles);
      if (target) {
        pending.push(target);
      } else {
        const onDisk = localCandidates(file, specifier)?.some(candidate => fs.existsSync(path.join(directory, candidate)));
        const reason = onDisk ? 'It exists locally but npm excludes it.' : 'It does not exist locally; build it before checking.';
        if (guarded) {
          result.warnings.push(diagnostic('GUARDED_IMPORT_NOT_PACKED', `${file} imports ${specifier} inside try/catch, but its target is missing from the npm package. Verify that the fallback handles this case.`, file, specifier));
        } else {
          result.errors.push(diagnostic('IMPORT_NOT_PACKED', `${file} imports ${specifier}, but its target is missing from the npm package. ${reason}`, file, specifier));
        }
      }
    }
  }
  return result;
}

module.exports = { checkPackage };
