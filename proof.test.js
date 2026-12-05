'use strict';
/* Scenario tests for proof.js: record a reference, replay against candidates.
 * Run: node --test proof.test.js */
const { test } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PROOF = path.join(__dirname, 'proof.js');

function setup(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proof-test-'));
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content, { mode: 0o755 });
  }
  return dir;
}

function runProof(dir, args) {
  return spawnSync('node', [PROOF, ...args], { cwd: dir, encoding: 'utf8' });
}

const REF_SH = `#!/usr/bin/env bash
# slugify: lowercase, spaces -> hyphens, collapse repeats
tr 'A-Z' 'a-z' | sed -e 's/[^a-z0-9]/-/g' -e 's/-\\{2,\\}/-/g' -e 's/^-//' -e 's/-$//'
echo
`;

const GOOD_JS = `#!/usr/bin/env node
let data = '';
process.stdin.on('data', (d) => (data += d));
process.stdin.on('end', () => {
  const out = data.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  process.stdout.write(out + '\\n');
});
`;

const BUGGY_JS = `#!/usr/bin/env node
// BUG: does not collapse repeated separators and keeps edge hyphens.
let data = '';
process.stdin.on('data', (d) => (data += d));
process.stdin.on('end', () => {
  process.stdout.write(data.toLowerCase().replace(/ /g, '-') + '\\n');
});
`;

const CASES = [
  { name: 'simple', stdin: 'Hello World' },
  { name: 'messy', stdin: '  Foo   Bar!! Baz  ' },
  { name: 'empty', stdin: '' },
];

function writeConfig(dir, candidate, extra = {}) {
  const cfg = {
    reference: ['bash', 'ref.sh'],
    candidate,
    golden: 'golden.json',
    cases: CASES,
    ...extra,
  };
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfg, null, 2));
}

test('faithful candidate passes the proof', () => {
  const dir = setup({ 'ref.sh': REF_SH, 'good.js': GOOD_JS });
  writeConfig(dir, ['node', 'good.js']);
  const rec = runProof(dir, ['record', '--config', 'config.json']);
  assert.strictEqual(rec.status, 0, rec.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'golden.json')));
  const ver = runProof(dir, ['verify', '--config', 'config.json']);
  assert.strictEqual(ver.status, 0, ver.stdout);
  assert.match(ver.stdout, /PROOF PASSED/);
  assert.match(ver.stdout, /PASS messy/);
});

test('buggy candidate fails the proof and names the case', () => {
  const dir = setup({ 'ref.sh': REF_SH, 'buggy.js': BUGGY_JS });
  writeConfig(dir, ['node', 'buggy.js']);
  assert.strictEqual(runProof(dir, ['record', '--config', 'config.json']).status, 0);
  const ver = runProof(dir, ['verify', '--config', 'config.json']);
  assert.strictEqual(ver.status, 1);
  assert.match(ver.stdout, /FAIL messy/);
  assert.match(ver.stdout, /PROOF FAILED/);
});

test('normalize rules absorb volatile output (timestamps)', () => {
  const refTs = `#!/usr/bin/env bash\ndate -u +%Y-%m-%dT%H:%M:%SZ\ncat\n`;
  const candTs = `#!/usr/bin/env bash\necho "1999-01-01T00:00:00Z"\ncat\n`;
  const dir = setup({ 'ref.sh': refTs, 'cand.sh': candTs });
  writeConfig(dir, ['bash', 'cand.sh'], {
    cases: [{ name: 'ts', stdin: 'payload' }],
    normalize: [{ pattern: '\\d{4}-\\d{2}-\\d{2}T[0-9:]+Z', replacement: '<ts>' }],
  });
  // reference for this test is the timestamped script, not the slugifier
  const cfgPath = path.join(dir, 'config.json');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  cfg.reference = ['bash', 'ref.sh'];
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  assert.strictEqual(runProof(dir, ['record', '--config', 'config.json']).status, 0);
  const ver = runProof(dir, ['verify', '--config', 'config.json']);
  assert.strictEqual(ver.status, 0, ver.stdout);
  assert.match(ver.stdout, /PROOF PASSED/);
});
