// npm run package:server — Windows server package for 172.30.162.128 (D-85, docs/deploy.md):
//   dist/package/ax-prototype-<version>.zip with the built app (DB mode), the data API (server/),
//   the demo data (public/mock) for loading, the API's runtime packages, Node.js for Windows and
//   install.ps1. The server needs nothing else installed except the shared PostgreSQL.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const NODE = 'v22.22.0';
const RUNTIME = ['pg', '@influxdata/influxdb-client'];

const commit = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim();
const name = `ax-prototype-${pkg.version}`;
const outDir = path.join(root, 'dist/package');
const stage = path.join(outDir, name);
const cache = path.join(outDir, '.cache');

const run = (cmd, args, cwd = root) => {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed`);
};
const tryRun = (cmd, args, cwd = root) => spawnSync(cmd, args, { cwd, stdio: 'ignore', shell: process.platform === 'win32' }).status === 0;
const copy = (from, to, filter) => fs.cpSync(path.join(root, from), path.join(stage, to ?? from), { recursive: true, filter });

console.log(`package:server — ${name} (${commit})`);
run('npm', ['run', 'build:db']);

fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
copy('dist-db');
copy('server', 'server', (f) => !/eval-assistant\.ts$|tsconfig\.json$/.test(f));
copy('public/mock');
copy('deploy/windows/install.ps1', 'install.ps1');

// Runtime packages of the data API only (the app itself is already built into dist-db).
const deps = Object.fromEntries(RUNTIME.map((d) => [d, lock.packages[`node_modules/${d}`].version]));
fs.writeFileSync(
  path.join(stage, 'package.json'),
  JSON.stringify({ name: 'ax-prototype-server', version: pkg.version, private: true, type: 'module', dependencies: deps }, null, 2) + '\n'
);
run('npm', ['install', '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock'], stage);

// Node.js for Windows (MIT), checked against the published SHA-256.
fs.mkdirSync(cache, { recursive: true });
const zipName = `node-${NODE}-win-x64.zip`;
const zipPath = path.join(cache, zipName);
if (!fs.existsSync(zipPath)) {
  const res = await fetch(`https://nodejs.org/dist/${NODE}/${zipName}`);
  if (!res.ok) throw new Error(`Node.js download failed: ${res.status}`);
  fs.writeFileSync(zipPath, Buffer.from(await res.arrayBuffer()));
}
const sums = await (await fetch(`https://nodejs.org/dist/${NODE}/SHASUMS256.txt`)).text();
const expected = sums.split('\n').find((l) => l.endsWith(zipName))?.split(/\s+/)[0];
const actual = crypto.createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex');
if (!expected || expected !== actual) throw new Error(`Node.js zip checksum mismatch (${actual} vs ${expected})`);
const nodeDir = path.join(stage, 'node');
fs.mkdirSync(nodeDir, { recursive: true });
// Extract node.exe and LICENSE (tar reads zip on Windows 10+ and with libarchive on Linux/macOS;
// Python is the fallback where tar cannot read zip).
const tmp = path.join(cache, 'node-extract');
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(tmp, { recursive: true });
const inner = `node-${NODE}-win-x64`;
if (!tryRun('tar', ['-xf', zipPath, '-C', tmp, `${inner}/node.exe`, `${inner}/LICENSE`])) {
  run('python3', ['-c', 'import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2], [sys.argv[3] + "/node.exe", sys.argv[3] + "/LICENSE"])', zipPath, tmp, inner]);
}
for (const f of ['node.exe', 'LICENSE']) fs.copyFileSync(path.join(tmp, inner, f), path.join(nodeDir, f));
fs.rmSync(tmp, { recursive: true, force: true });

fs.writeFileSync(
  path.join(stage, 'VERSION.txt'),
  `${name}\ncommit ${commit}\nnode ${NODE}\ntime series: PostgreSQL (AX_TS_STORE=postgres)\n`
);
// Korean notes with a BOM so Windows Notepad shows them correctly.
fs.writeFileSync(path.join(stage, 'README.txt'), '﻿' + fs.readFileSync(path.join(root, 'deploy/windows/README.txt'), 'utf8'));

// Zip (deflate) and checksum.
const zipOut = path.join(outDir, `${name}.zip`);
fs.rmSync(zipOut, { force: true });
// Windows: tar -a makes a zip from the extension (Windows 10+). Elsewhere: Python's zipfile.
if (process.platform === 'win32') run('tar', ['-a', '-c', '-f', zipOut, '-C', outDir, name]);
else {
  run('python3', ['-c', `
import os, sys, zipfile
src, out, top = sys.argv[1], sys.argv[2], sys.argv[3]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for d, _, files in os.walk(src):
        for f in sorted(files):
            p = os.path.join(d, f)
            z.write(p, os.path.join(top, os.path.relpath(p, src)))
`, stage, zipOut, name]);
}
const sha = crypto.createHash('sha256').update(fs.readFileSync(zipOut)).digest('hex');
fs.writeFileSync(`${zipOut}.sha256`, `${sha}  ${name}.zip\n`);
console.log(`package:server — ${path.relative(root, zipOut)} ${(fs.statSync(zipOut).size / 1048576).toFixed(1)} MB\nsha256: ${sha}`);
