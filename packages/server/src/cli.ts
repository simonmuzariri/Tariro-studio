#!/usr/bin/env node
/**
 * The Tariro server (Tariro Online and the shared parts library), run on a computer of your own:
 *
 *   tariro-server serve                     start it (PORT, HOST, TARIRO_PARTS_DATA, TARIRO_PARTS_OPEN_SIGNUP)
 *   tariro-server add-account NAME [ROLE]   make an account (member, moderator or admin); the password is
 *                                                 read from TARIRO_PARTS_PASSWORD or asked for, never from the command line
 *   tariro-server set-role NAME ROLE        give or take the moderator or admin role
 *   tariro-server set-password NAME         a new password for an account (it is signed out everywhere)
 *   tariro-server delete-account NAME [yes] delete an account and all that is its own, for someone who asked by
 *                                                 email; without "yes" it only says what would go
 *   tariro-server approve-school NAME [no]  approve (or unapprove) a school's account on Tariro Online
 *
 * TARIRO_WEB_ROOT, when set, is the web build of the app (packages/app/out/web): at /app/ when there is a
 * site (TARIRO_SITE_ROOT, packages/site/dist, served at /), and then only for people who are signed in;
 * otherwise at /, where the app asks for a sign-in itself. TARIRO_DOWNLOADS is a folder
 * of installers served at /downloads/.
 * TARIRO_PCB_LIBRARIES is the component libraries for the PCB Designer online (a folder with symbols/ and
 * footprints/; pcb-libraries in the data folder unless it is set). Without them only the starter parts work.
 * ANTHROPIC_API_KEY, with @anthropic-ai/sdk installed beside the server, turns the code agent on.
 *
 * It listens on 127.0.0.1:8787 unless HOST and PORT say otherwise. Put it behind HTTPS (a reverse proxy
 * such as Caddy or nginx) before anyone else's computer talks to it: passwords and session tokens travel in it.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { createTariroServer } from './onlineRoutes.js';
import { deleteAccount, deletionLines } from './deletion.js';
import { Online } from './online.js';
import { Store, type Role } from './store.js';

const dataDir = process.env['TARIRO_PARTS_DATA'] ?? join(process.cwd(), 'parts-data');
mkdirSync(dataDir, { recursive: true });
const store = new Store(join(dataDir, 'library.sqlite'));
const [command, name, roleArg] = process.argv.slice(2);
const role = (roleArg ?? 'member') as Role;

async function password(): Promise<string> {
  const fromEnv = process.env['TARIRO_PARTS_PASSWORD'];
  if (fromEnv) return fromEnv;
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const p = await rl.question('Password (10 characters or more): ');
  rl.close();
  return p;
}

if (command === 'serve') {
  const port = Number(process.env['PORT'] ?? 8787);
  const host = process.env['HOST'] ?? '127.0.0.1';
  const webRoot = process.env['TARIRO_WEB_ROOT'];
  const siteRoot = process.env['TARIRO_SITE_ROOT'];
  const downloadsRoot = process.env['TARIRO_DOWNLOADS'];
  const pcbLibraries = process.env['TARIRO_PCB_LIBRARIES'] ?? join(dataDir, 'pcb-libraries');
  const { server, online } = createTariroServer({ store, pcbLibraries, openSignup: process.env['TARIRO_PARTS_OPEN_SIGNUP'] !== '0', ...(webRoot ? { webRoot } : {}), ...(siteRoot ? { siteRoot } : {}), ...(downloadsRoot ? { downloadsRoot } : {}) });
  server.listen(port, host, () =>
    console.log(`Tariro server on http://${host}:${port} (data in ${dataDir}${siteRoot ? `; site from ${siteRoot}` : ''}${webRoot ? `; app from ${webRoot}${siteRoot ? ' at /app/' : ''}` : ''}${downloadsRoot ? `; downloads from ${downloadsRoot}` : ''}${online.pcb.libraries ? `; component libraries from ${pcbLibraries}` : '; no component libraries'})`),
  );
  // The first library search reads every library: done ahead, so nobody waits for it.
  setTimeout(() => void online.pcb.libraries?.allSymbols(), 5000).unref();
  const stop = () => server.close(() => (store.close(), process.exit(0)));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
} else if (command === 'add-account' && name && ['member', 'moderator', 'admin'].includes(role)) {
  const a = await store.createAccount(name, await password(), role);
  store.log(undefined, 'add-account', `account:${a.name}`, a.role);
  console.log(`Made ${a.role} ${a.name}.`);
  store.close();
} else if (command === 'set-role' && name && ['member', 'moderator', 'admin'].includes(role)) {
  const a = store.accountByName(name);
  if (!a) throw new Error('No such account.');
  store.db.prepare('UPDATE accounts SET role = ? WHERE id = ?').run(role, a.id);
  store.log(undefined, 'role', `account:${a.name}`, role);
  console.log(`${a.name} is now ${role}.`);
  store.close();
} else if (command === 'set-password' && name) {
  await store.setPassword(name, await password());
  console.log(`New password set for ${name}; its sessions have ended.`);
  store.close();
} else if (command === 'delete-account' && name) {
  const online = new Online(store);
  const a = store.accountByName(name);
  if (!a) {
    console.error(`No account is called ${name}.`);
    process.exitCode = 1;
  } else if (roleArg !== 'yes') {
    console.log(`Deleting ${a.name} would delete, for good:`);
    const { lines, kept } = deletionLines(online, a);
    for (const l of lines) console.log(`  - ${l}`);
    if (kept.length) console.log('This stays:');
    for (const l of kept) console.log(`  - ${l}`);
    console.log(`Nothing is deleted yet. To do it: tariro-server delete-account ${a.name} yes`);
  } else {
    deleteAccount(online, a, 'by the platform, as asked');
    console.log(`Deleted ${a.name}.`);
  }
  store.close();
} else if (command === 'approve-school' && name) {
  const online = new Online(store);
  const admin = { id: 0, name: 'cli', role: 'admin' as const, suspended: false, created: '' };
  online.approveSchool(admin, name, roleArg !== 'no');
  console.log(roleArg === 'no' ? `School ${name} is no longer approved.` : `School ${name} is approved.`);
  store.close();
} else {
  console.log('Usage: tariro-server serve | add-account NAME [member|moderator|admin] | set-role NAME member|moderator|admin | set-password NAME | delete-account NAME [yes] | approve-school SCHOOL_ACCOUNT [no]');
  process.exit(command ? 1 : 0);
}
