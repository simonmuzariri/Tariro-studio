#!/usr/bin/env node
/**
 * The shared parts library, run on a computer of your own:
 *
 *   tariro-parts-server serve                     start it (PORT, HOST, TARIRO_PARTS_DATA, TARIRO_PARTS_OPEN_SIGNUP)
 *   tariro-parts-server add-account NAME [ROLE]   make an account (member, moderator or admin); the password is
 *                                                 read from TARIRO_PARTS_PASSWORD or asked for, never from the command line
 *   tariro-parts-server set-role NAME ROLE        give or take the moderator or admin role
 *   tariro-parts-server set-password NAME         a new password for an account (it is signed out everywhere)
 *
 * It listens on 127.0.0.1:8787 unless HOST and PORT say otherwise. Put it behind HTTPS (a reverse proxy
 * such as Caddy or nginx) before anyone else's computer talks to it: passwords and session tokens travel in it.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { createPartsServer } from './server.js';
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
  const server = createPartsServer({ store, openSignup: process.env['TARIRO_PARTS_OPEN_SIGNUP'] !== '0' });
  server.listen(port, host, () => console.log(`Tariro shared parts library on http://${host}:${port} (data in ${dataDir})`));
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
} else {
  console.log('Usage: tariro-parts-server serve | add-account NAME [member|moderator|admin] | set-role NAME member|moderator|admin | set-password NAME');
  process.exit(command ? 1 : 0);
}
