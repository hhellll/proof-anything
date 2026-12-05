#!/usr/bin/env node
'use strict';
/*
 * proof-anything — a record-and-replay verification gate for rewrites.
 *
 *   node proof.js record  --config proof.config.json
 *   node proof.js verify  --config proof.config.json
 *
 * record: runs every case against the REFERENCE command and stores the
 *         outputs (stdout, stderr, exit code) in a golden trace file.
 * verify: runs the same cases against the CANDIDATE command and diffs the
 *         outputs against the golden trace. Exit 0 = behaviour matches,
 *         1 = at least one case differs, 2 = usage/config error.
 *
 * Config (JSON):
 * {
 *   "reference": ["node", "old.js"],        // array: case args are appended
 *   "candidate": "node new.js",             // string: run as-is via shell
 *   "golden": "golden.json",                // optional, default <config>.golden.json
 *   "timeoutMs": 30000,                     // optional per-case timeout
 *   "env": { "LC_ALL": "C" },               // optional base env for both sides
 *   "normalize": [                          // optional regex redactions applied
 *     { "pattern": "\\d{4}-\\d{2}-\\d{2}", "replacement": "<date>" }
 *   ],
 *   "cases": [
 *     { "name": "basic", "args": ["a", "b"], "stdin": "hello\n", "env": {} }
 *   ]
 * }
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

function fail(msg) {
  console.error(`proof: ${msg}`);
  process.exit(2);
}

function parseArgs(argv) {
  const out = { command: argv[0], config: null };
  for (let i = 1; i < argv.length; i++) {
    if (argv[i] === '--config') out.config = argv[++i];
    else if (argv[i] === '--golden') out.golden = argv[++i];
    else fail(`unknown argument: ${argv[i]}`);
  }
  if (!['record', 'verify'].includes(out.command)) {
    fail('usage: node proof.js <record|verify> --config <file> [--golden <file>]');
  }
  if (!out.config) fail('missing --config <file>');
  return out;
}

function loadConfig(configPath) {
  let cfg;
  try {
    cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (e) {
    fail(`cannot read config ${configPath}: ${e.message}`);
  }
  if (!Array.isArray(cfg.cases) || cfg.cases.length === 0) fail('config.cases must be a non-empty array');
  return cfg;
}

function runCase(command, testCase, cfg) {
  const env = { ...process.env, ...(cfg.env || {}), ...(testCase.env || {}) };
  const timeout = cfg.timeoutMs || 30000;
  let res;
  if (Array.isArray(command)) {
    res = spawnSync(command[0], [...command.slice(1), ...(testCase.args || [])], {
      input: testCase.stdin || '',
      encoding: 'utf8',
      timeout,
      env,
    });
  } else if (typeof command === 'string') {
    res = spawnSync(command, {
      input: testCase.stdin || '',
      encoding: 'utf8',
      timeout,
      env,
      shell: true,
    });
  } else {
    fail('command must be a string or an array');
  }
  if (res.error) {
    return { name: testCase.name, stdout: '', stderr: `spawn error: ${res.error.message}`, exitCode: -1 };
  }
  return {
    name: testCase.name,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    exitCode: res.status === null ? -1 : res.status,
  };
}

function makeNormalizer(cfg) {
  const rules = (cfg.normalize || []).map((r) => ({
    re: new RegExp(r.pattern, 'g'),
    replacement: r.replacement ?? '',
  }));
  return (text) => rules.reduce((acc, r) => acc.replace(r.re, r.replacement), text);
}

function firstDiff(expected, actual) {
  const e = expected.split('\n');
  const a = actual.split('\n');
  const n = Math.max(e.length, a.length);
  for (let i = 0; i < n; i++) {
    if (e[i] !== a[i]) {
      return `line ${i + 1}:\n  expected: ${JSON.stringify(e[i] ?? '<missing>')}\n  actual:   ${JSON.stringify(a[i] ?? '<missing>')}`;
    }
  }
  return 'outputs differ';
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const cfg = loadConfig(args.config);
  const goldenPath = args.golden || cfg.golden || `${args.config}.golden.json`;
  const normalize = makeNormalizer(cfg);

  if (args.command === 'record') {
    if (!cfg.reference) fail('config.reference is required for record');
    const traces = cfg.cases.map((c) => runCase(cfg.reference, c, cfg));
    const golden = { version: 1, recordedAt: new Date().toISOString(), cases: traces };
    fs.writeFileSync(goldenPath, JSON.stringify(golden, null, 2) + '\n');
    console.log(`recorded ${traces.length} case(s) from the reference -> ${goldenPath}`);
    for (const t of traces) console.log(`  recorded: ${t.name} (exit ${t.exitCode})`);
    return;
  }

  // verify
  if (!cfg.candidate) fail('config.candidate is required for verify');
  let golden;
  try {
    golden = JSON.parse(fs.readFileSync(goldenPath, 'utf8'));
  } catch (e) {
    fail(`cannot read golden trace ${goldenPath}: ${e.message} (run record first)`);
  }
  const goldenByName = new Map(golden.cases.map((c) => [c.name, c]));
  let failures = 0;
  for (const testCase of cfg.cases) {
    const expected = goldenByName.get(testCase.name);
    if (!expected) {
      console.log(`FAIL ${testCase.name}: no golden trace recorded for this case`);
      failures++;
      continue;
    }
    const actual = runCase(cfg.candidate, testCase, cfg);
    const problems = [];
    if (normalize(expected.stdout) !== normalize(actual.stdout)) {
      problems.push(`stdout differs — ${firstDiff(normalize(expected.stdout), normalize(actual.stdout))}`);
    }
    if (normalize(expected.stderr) !== normalize(actual.stderr)) {
      problems.push(`stderr differs — ${firstDiff(normalize(expected.stderr), normalize(actual.stderr))}`);
    }
    if (expected.exitCode !== actual.exitCode) {
      problems.push(`exit code differs — expected ${expected.exitCode}, actual ${actual.exitCode}`);
    }
    if (problems.length === 0) {
      console.log(`PASS ${testCase.name}`);
    } else {
      failures++;
      console.log(`FAIL ${testCase.name}`);
      for (const p of problems) console.log(`  ${p}`);
    }
  }
  console.log(
    failures === 0
      ? `\nPROOF PASSED: candidate matches the reference on all ${cfg.cases.length} case(s).`
      : `\nPROOF FAILED: ${failures} of ${cfg.cases.length} case(s) differ from the reference.`
  );
  process.exit(failures === 0 ? 0 : 1);
}

if (require.main === module) main();
module.exports = { runCase, makeNormalizer, firstDiff };
