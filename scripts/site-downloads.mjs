// A downloads folder for the Tariro server (TARIRO_DOWNLOADS), made of links to the builds on this
// machine: the Linux packages in packages/app/release and the Android APK. Nothing is copied or uploaded.
//   node scripts/site-downloads.mjs [folder]     (default ~/.local/share/tariro-online/downloads)
import { existsSync, lstatSync, mkdirSync, readdirSync, readlinkSync, symlinkSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(fileURLToPath(import.meta.url), '../..');
const out = resolve(process.argv[2] ?? join(homedir(), '.local/share/tariro-online/downloads'));
mkdirSync(out, { recursive: true });
const version = JSON.parse(await (await import('node:fs/promises')).readFile(join(ROOT, 'packages/app/package.json'), 'utf8')).version;
const release = join(ROOT, 'packages/app/release');
const wanted = [];
if (existsSync(release))
  for (const f of readdirSync(release)) if (/\.(AppImage|deb|zip|exe)$/i.test(f)) wanted.push([f, join(release, f)]);
// The Android build: a release APK when there is one, otherwise the debug (test) build, named as such.
const apkRelease = join(ROOT, 'packages/app/android/app/build/outputs/apk/release/app-release.apk');
const apkDebug = join(ROOT, 'packages/app/android/app/build/outputs/apk/debug/app-debug.apk');
if (existsSync(apkRelease)) wanted.push([`Tariro-Studio-${version}-android.apk`, apkRelease]);
else if (existsSync(apkDebug)) wanted.push([`Tariro-Studio-${version}-android-test.apk`, apkDebug]);
for (const [name, target] of wanted) {
  const link = join(out, name);
  if (existsSync(link) || lstatSync(link, { throwIfNoEntry: false })) {
    if (lstatSync(link).isSymbolicLink() && readlinkSync(link) === target) continue;
    if (!lstatSync(link).isSymbolicLink()) {
      console.log(`left as it is (not a link): ${link}`);
      continue;
    }
    unlinkSync(link);
  }
  symlinkSync(target, link);
  console.log(`${name} -> ${target}`);
}
console.log(`downloads in ${out}`);
