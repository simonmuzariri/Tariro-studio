#!/usr/bin/env node
/**
 * Fetch the autorouter (Freerouting, GPL-3.0) into resources/freerouting/, pinned to one release and
 * checked against its SHA-256. The jar is not committed (66 MB); the app looks for it there in
 * development, in the packaged app's resources, or in <user data>/freerouting.
 *
 *   node scripts/fetch-freerouting.mjs
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = '2.6.0';
const SHA256 = 'a2929fe37767a71d119f52ac99a1615a9aa2b0538742fa514ddafd72a7785729';
const URL = `https://github.com/freerouting/freerouting/releases/download/v${VERSION}/freerouting-${VERSION}.jar`;

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'resources', 'freerouting');
const file = join(dir, `freerouting-${VERSION}.jar`);
const sha = (b) => createHash('sha256').update(b).digest('hex');

if (existsSync(file) && sha(readFileSync(file)) === SHA256) {
  console.log(`Already there: ${file}`);
  process.exit(0);
}
console.log(`Downloading ${URL} …`);
const res = await fetch(URL, { redirect: 'follow' });
if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
const bytes = Buffer.from(await res.arrayBuffer());
if (sha(bytes) !== SHA256) throw new Error('The download does not match the expected SHA-256; not saved.');
mkdirSync(dir, { recursive: true });
writeFileSync(file, bytes);
console.log(`Saved ${file} (${(bytes.length / 1e6).toFixed(1)} MB). Freerouting is GPL-3.0: https://github.com/freerouting/freerouting`);
