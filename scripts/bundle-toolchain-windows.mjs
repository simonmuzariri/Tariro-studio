#!/usr/bin/env node
/**
 * Build the Windows (x64) toolchain bundle on another OS, so the Windows installer can be made
 * on Linux. `bundle-toolchain.mjs` cannot do this: arduino-cli only installs tools for the OS it
 * runs on. Instead this takes the bundle already made for this OS and swaps every tool for its
 * Windows build, laid out the way arduino-cli installs them:
 *
 *   resources/arduino-cli/win32-x64/arduino-cli.exe   pinned arduino-cli, checksum-verified
 *   resources/arduino-data-win32-x64/                 the cores of resources/arduino-data, Windows tools
 *   resources/toolchain-win32-x64.json                what is inside (also the bundle id)
 *
 * The libraries (resources/arduino-libraries) are source code and shared by both.
 * Each tool comes from the URL in Arduino's package index (as signed by Arduino and verified by
 * arduino-cli when the index was fetched) and must match the SHA-256 the index gives.
 *
 * Usage: node scripts/bundle-toolchain.mjs  (for this OS, first), then
 *        node scripts/bundle-toolchain-windows.mjs
 * Needs the internet, and `tar` and `unzip`. Nothing here is committed; see .gitignore.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const resources = join(root, 'resources');
const from = join(resources, 'arduino-data');
const data = join(resources, 'arduino-data-win32-x64');
const cliDir = join(resources, 'arduino-cli', 'win32-x64');
const CLI = ['arduino-cli_1.3.1_Windows_64bit.zip', 'cfece6f356fdc9ca003cc3f0a488470030719c8e0e7bfce5e42ac9410d87441f'];
/** Windows builds, best first: 64-bit, else 32-bit (runs on 64-bit Windows). */
const HOSTS = ['x86_64-mingw32', 'i686-mingw32'];

const say = (m) => console.log(`[bundle-win] ${m}`);
const die = (m) => {
  console.error(`[bundle-win] ${m}`);
  process.exit(1);
};
if (!existsSync(join(from, 'packages'))) die('Run scripts/bundle-toolchain.mjs first: resources/arduino-data is missing.');
const work = mkdtempSync(join(tmpdir(), 'tariro-win-'));

/** Download, check the SHA-256, unpack into a fresh folder; returns that folder. */
async function fetchArchive(url, sha256, name) {
  say(`downloading ${name}`);
  let bytes;
  // A dropped connection (here or while reading the body) is tried again, up to four times.
  for (let i = 1; !bytes; i++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      bytes = Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (i >= 4) die(`download of ${url} failed: ${e.message}`);
      say(`retrying ${name} (${i}/3): ${e.message}`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  const got = createHash('sha256').update(bytes).digest('hex');
  if (got !== sha256.toLowerCase()) die(`checksum mismatch for ${name}: expected ${sha256}, got ${got}`);
  const file = join(work, name);
  writeFileSync(file, bytes);
  const out = mkdtempSync(join(work, 'x-'));
  const r = /\.zip$/i.test(name) ? spawnSync('unzip', ['-q', file, '-d', out], { stdio: 'inherit' }) : spawnSync('tar', ['-xf', file, '-C', out], { stdio: 'inherit' });
  if (r.status !== 0) die(`could not unpack ${name}`);
  rmSync(file);
  return out;
}

// ───────────────────────── 1. arduino-cli.exe ─────────────────────────
const cli = join(cliDir, 'arduino-cli.exe');
const cliSha = existsSync(cli) ? createHash('sha256').update(readFileSync(cli)).digest('hex') : '';
const marker = join(cliDir, '.from');
if (existsSync(cli) && existsSync(marker) && readFileSync(marker, 'utf8').trim() === CLI[0]) say(`arduino-cli.exe already in ${cliDir} (${cliSha.slice(0, 12)}…)`);
else {
  const out = await fetchArchive(`https://downloads.arduino.cc/arduino-cli/${CLI[0]}`, CLI[1], CLI[0]);
  mkdirSync(cliDir, { recursive: true });
  cpSync(join(out, 'arduino-cli.exe'), cli);
  writeFileSync(marker, CLI[0] + '\n');
}

// ───────────────────────── 2. the cores, with Windows tools ─────────────────────────
rmSync(data, { recursive: true, force: true });
// Everything but the tools (and arduino-cli's own install id, which must not be shared by every copy).
cpSync(from, data, { recursive: true, filter: (src) => !/[\\/]packages[\\/][^\\/]+[\\/]tools([\\/]|$)/.test(src.slice(from.length)) && !src.endsWith('inventory.yaml') });

const index = JSON.parse(readFileSync(join(from, 'package_index.json'), 'utf8'));
const tools = [];
for (const pkg of readdirSync(join(from, 'packages'))) {
  const dir = join(from, 'packages', pkg, 'tools');
  if (!existsSync(dir)) continue;
  for (const name of readdirSync(dir))
    for (const version of readdirSync(join(dir, name))) {
      const entry = index.packages.find((p) => p.name === pkg)?.tools.find((t) => t.name === name && t.version === version);
      if (!entry) die(`${pkg}:${name}@${version} is not in the package index`);
      const system = HOSTS.map((h) => entry.systems.find((s) => s.host === h)).find(Boolean);
      if (!system) die(`${pkg}:${name}@${version} has no Windows build`);
      const [algo, sha] = system.checksum.split(':');
      if (algo !== 'SHA-256') die(`${name}: unexpected checksum type ${algo}`);
      const out = await fetchArchive(system.url, sha, system.archiveFileName);
      // As arduino-cli does: an archive with one folder at the top is unpacked from inside it.
      const top = readdirSync(out);
      const content = top.length === 1 && statSync(join(out, top[0])).isDirectory() ? join(out, top[0]) : out;
      const to = join(data, 'packages', pkg, 'tools', name, version);
      mkdirSync(dirname(to), { recursive: true });
      renameSync(content, to);
      tools.push(`${pkg}:${name}@${version} (${system.host})`);
    }
}
rmSync(work, { recursive: true, force: true });

// ───────────────────────── 3. manifest ─────────────────────────
const size = (dir) => readdirSync(dir, { withFileTypes: true, recursive: true }).reduce((n, e) => (e.isFile() ? n + statSync(join(e.parentPath, e.name)).size : n), 0);
const base = JSON.parse(readFileSync(join(resources, 'toolchain.json'), 'utf8'));
const manifest = {
  ...base,
  platform: 'win32-x64',
  tools,
  megabytes: Math.round((size(data) + size(join(resources, 'arduino-libraries')) + statSync(cli).size) / 1e6),
};
writeFileSync(join(resources, 'toolchain-win32-x64.json'), JSON.stringify(manifest, null, 2) + '\n');
say(`done: ${tools.length} tools, ${manifest.megabytes} MB`);
