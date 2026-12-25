/**
 * Signing in with Google, GitHub or Facebook (OAuth 2.0, the authorisation-code flow, on the server), and
 * password resets by email.
 *
 * Set up by whoever runs the server (docs/SIGN_IN_SETUP.md):
 *   TARIRO_PUBLIC_URL               https://tariro.example.org   (the address people use; callbacks go there)
 *   TARIRO_GOOGLE_CLIENT_ID / _SECRET
 *   TARIRO_GITHUB_CLIENT_ID / _SECRET
 *   TARIRO_FACEBOOK_CLIENT_ID / _SECRET   (Meta calls them the app ID and app secret)
 * A provider without its two keys is not offered.
 *
 * The flow:
 * 1. The page (or the desktop or phone app, in the system browser) goes to /api/auth/<provider>/start.
 *    The server remembers a random `state` and sends the browser to that service.
 * 2. They send it back to /api/auth/<provider>/callback with a code. The server checks the state,
 *    swaps the code for the person's id and email at the provider (server to server), and:
 *    - an account already signs in this way: a session;
 *    - otherwise: a "finish your account" step on the site (username, student or educator, date of
 *      birth), because Tariro's age rules need them. Under 13 is refused there.
 * 3. A browser page gets its session with a one-time code in the address (?signin=…), swapped once
 *    for the token. The desktop and phone apps start with a random `flow` id of their own and ask the
 *    server for the result (POST /api/auth/poll) until it is there.
 *
 * Accounts are never joined by email address alone: an email someone typed when signing up with a
 * password was never checked, so trusting it could hand their account to someone else.
 */
import { createHmac, randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Mailer } from './mail.js';
import type { Online, ProvenIdentity } from './online.js';
import { Html, Redirect, type HandlerContext, type Route } from './server.js';
import { EMAIL_RULE, SERVICES, StoreError, type Account, type ServiceName } from './store.js';

export type OAuthProviderName = ServiceName;
export interface OAuthProvider {
  clientId: string;
  clientSecret: string;
  /** Overridable for tests (a stand-in provider). */
  authorizeUrl?: string;
  tokenUrl?: string;
  apiUrl?: string;
}
export interface AuthOptions {
  /** The address people use for this server, e.g. https://tariro.example.org (else from the request). */
  publicUrl?: string;
  google?: OAuthProvider;
  github?: OAuthProvider;
  facebook?: OAuthProvider;
  /**
   * May people of 13 and over sign up with a username and a password? By default only on a server with no
   * sign-in service (a school's own, say): where there is one, they use it. Under-13s always can, with a class code.
   */
  passwordSignup?: boolean;
  /** Sends reset links; without it, resets are not offered. */
  mailer?: Mailer;
  now?: () => number;
}

export function authFromEnv(env: NodeJS.ProcessEnv = process.env): Omit<AuthOptions, 'mailer'> {
  const p = (k: string): OAuthProvider | undefined => {
    const id = env[`TARIRO_${k}_CLIENT_ID`];
    const secret = env[`TARIRO_${k}_CLIENT_SECRET`];
    return id && secret ? { clientId: id, clientSecret: secret } : undefined;
  };
  const google = p('GOOGLE');
  const github = p('GITHUB');
  const facebook = p('FACEBOOK');
  return { ...(env['TARIRO_PUBLIC_URL'] ? { publicUrl: env['TARIRO_PUBLIC_URL'].replace(/\/+$/, '') } : {}), ...(google ? { google } : {}), ...(github ? { github } : {}), ...(facebook ? { facebook } : {}) };
}

/** Where each service signs people in, and what Tariro asks it for: who they are and their email. */
const ENDPOINTS: Record<OAuthProviderName, { authorize: string; token: string; api: string; scope: string }> = {
  google: { authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', api: 'https://openidconnect.googleapis.com/v1/userinfo', scope: 'openid email' },
  github: { authorize: 'https://github.com/login/oauth/authorize', token: 'https://github.com/login/oauth/access_token', api: 'https://api.github.com', scope: 'user:email' },
  facebook: { authorize: 'https://www.facebook.com/v24.0/dialog/oauth', token: 'https://graph.facebook.com/v24.0/oauth/access_token', api: 'https://graph.facebook.com/v24.0', scope: 'public_profile,email' },
};
export const passwordSignup = (o: AuthOptions): boolean => o.passwordSignup ?? !(o.google || o.github || o.facebook);
const TEN_MIN = 10 * 60 * 1000;
const rand = () => randomBytes(24).toString('base64url');
/** Where a browser may be sent back to after signing in: this server's own pages only. */
const safeReturn = (r: string | null) => (r && /^\/(app\/|account)[A-Za-z0-9/_?=&.-]*$/.test(r) && !r.startsWith('//') ? r : '/account');
const FLOW_RULE = /^[A-Za-z0-9_-]{20,64}$/;

const html = (title: string, body: string) =>
  new Html(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>` +
      `<style>body{font:17px/1.5 system-ui,sans-serif;background:#f7f3ec;color:#1d1a16;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box}main{max-width:28em}h1{font-size:28px;margin:0 0 12px}</style>` +
      `</head><body><main>${body}</main></body></html>`,
  );
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function authRoutes(online: Online, opts: AuthOptions): Route[] {
  const now = opts.now ?? Date.now;
  const store = online.store;
  /** state → where the sign-in started. */
  const states = new Map<string, { provider: OAuthProviderName; flow: string | null; ret: string; at: number }>();
  /** One-time codes a browser page swaps for its session. */
  const codes = new Map<string, { token: string; at: number }>();
  /** An app's flow id → its result, once there is one. */
  const flows = new Map<string, { token: string; at: number }>();
  /** People a sign-in service vouched for, finishing their Tariro account. */
  const pending = new Map<string, { identity: ProvenIdentity; name: string; flow: string | null; ret: string; at: number }>();
  const sweep = () => {
    const t = now();
    for (const m of [states, codes, flows, pending] as Array<Map<string, { at: number }>>) for (const [k, v] of m) if (t - v.at > TEN_MIN) m.delete(k);
  };
  const resetTries = new Map<string, number[]>();

  const provider = (name: string): [OAuthProviderName, OAuthProvider] => {
    if (!Object.hasOwn(SERVICES, name)) throw new StoreError(404, 'Not found.');
    const service = name as OAuthProviderName;
    const p = opts[service];
    if (!p) throw new StoreError(404, `Sign-in with ${SERVICES[service]} is not set up on this server.`);
    return [service, p];
  };
  const base = (req: IncomingMessage) => {
    if (opts.publicUrl) return opts.publicUrl;
    const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]?.trim() || 'http';
    return `${proto}://${req.headers.host ?? 'localhost'}`;
  };
  const callbackUrl = (req: IncomingMessage, p: OAuthProviderName) => `${base(req)}/api/auth/${p}/callback`;

  /** The code from the provider → who the person is there. */
  async function whoAtProvider(name: OAuthProviderName, p: OAuthProvider, code: string, redirectUri: string): Promise<ProvenIdentity & { suggest: string }> {
    const form = new URLSearchParams({ code, client_id: p.clientId, client_secret: p.clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' });
    const tokenUrl = p.tokenUrl ?? ENDPOINTS[name].token;
    const api = p.apiUrl ?? ENDPOINTS[name].api;
    const t = (await (await fetch(tokenUrl, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: form, signal: AbortSignal.timeout(15_000) })).json()) as {
      access_token?: string;
    };
    if (!t.access_token) throw new StoreError(400, 'The sign-in did not finish. Try again.');
    const get = async (url: string) => {
      const r = await fetch(url, { headers: { Authorization: `Bearer ${t.access_token}`, Accept: 'application/json', 'User-Agent': 'Tariro-Server' }, signal: AbortSignal.timeout(15_000) });
      if (!r.ok) throw new StoreError(502, 'The sign-in service did not answer. Try again.');
      return r.json() as Promise<unknown>;
    };
    if (name === 'google') {
      const u = (await get(api)) as { sub?: string; email?: string; email_verified?: boolean; given_name?: string };
      if (!u.sub) throw new StoreError(502, 'Google did not say who you are. Try again.');
      return { provider: 'google', subject: u.sub, email: u.email && u.email_verified ? u.email : null, suggest: u.email?.split('@')[0] ?? u.given_name ?? '' };
    }
    if (name === 'facebook') {
      // The proof shows the call comes from this server (Meta can require it: "Require app secret").
      const proof = createHmac('sha256', p.clientSecret).update(t.access_token).digest('hex');
      const u = (await get(`${api}/me?fields=id,first_name,email&appsecret_proof=${proof}`)) as { id?: string; first_name?: string; email?: string };
      if (!u.id) throw new StoreError(502, 'Facebook did not say who you are. Try again.');
      // People who joined with a phone number, or who said no to sharing it, have no email here.
      return { provider: 'facebook', subject: u.id, email: u.email ?? null, suggest: u.email?.split('@')[0] ?? u.first_name ?? '' };
    }
    const u = (await get(`${api}/user`)) as { id?: number; login?: string };
    if (!u.id) throw new StoreError(502, 'GitHub did not say who you are. Try again.');
    const emails = ((await get(`${api}/user/emails`).catch(() => [])) as Array<{ email: string; primary: boolean; verified: boolean }>) ?? [];
    const primary = emails.find((e) => e.primary && e.verified);
    return { provider: 'github', subject: String(u.id), email: primary?.email ?? null, suggest: u.login ?? '' };
  }

  /** Signed in: give the session to whoever started (a browser page, or an app waiting on its flow). */
  const deliver = (token: string, flow: string | null, ret: string, setSession: HandlerContext['setSession']) => {
    if (flow) {
      flows.set(flow, { token, at: now() });
      return html('Signed in', '<h1>You are signed in</h1><p>Go back to Tariro Studio: it carries on with your account. You can close this tab.</p>');
    }
    // The app's page is only served to a signed-in browser, so it needs its cookie before it gets there.
    setSession(token);
    const code = rand();
    codes.set(code, { token, at: now() });
    return new Redirect(`${ret}${ret.includes('?') ? '&' : '?'}signin=${code}`);
  };

  return [
    [
      'GET',
      /^\/api\/auth\/providers$/,
      () => [200, { google: !!opts.google, github: !!opts.github, facebook: !!opts.facebook, email: true, reset: !!opts.mailer, passwordSignup: passwordSignup(opts) }],
    ],
    [
      'GET',
      /^\/api\/auth\/(google|github|facebook)\/start$/,
      ({ req, params, query }) => {
        sweep();
        const [name, p] = provider(params[0]!);
        const flow = query.get('flow');
        if (flow !== null && !FLOW_RULE.test(flow)) throw new StoreError(400, 'Not a sign-in from Tariro Studio.');
        const state = rand();
        states.set(state, { provider: name, flow, ret: safeReturn(query.get('return')), at: now() });
        const q = new URLSearchParams({ client_id: p.clientId, redirect_uri: callbackUrl(req, name), state, response_type: 'code', scope: ENDPOINTS[name].scope });
        if (name === 'google') q.set('prompt', 'select_account');
        return [302, new Redirect(`${p.authorizeUrl ?? ENDPOINTS[name].authorize}?${q}`)];
      },
    ],
    [
      'GET',
      /^\/api\/auth\/(google|github|facebook)\/callback$/,
      async ({ req, params, query, setSession }) => {
        sweep();
        const [name, p] = provider(params[0]!);
        const st = states.get(query.get('state') ?? '');
        if (!st || st.provider !== name) return [400, html('Sign-in', '<h1>That sign-in has expired</h1><p>Go back and press the button again.</p>')];
        states.delete(query.get('state')!);
        const code = query.get('code');
        if (!code) return [200, html('Sign-in', '<h1>Sign-in cancelled</h1><p>Nothing was changed. Go back to Tariro Studio to try again.</p>')];
        let who: Awaited<ReturnType<typeof whoAtProvider>>;
        let existing: Account | undefined;
        try {
          who = await whoAtProvider(name, p, code, callbackUrl(req, name));
          existing = store.identity(who.provider, who.subject);
          if (existing) return [200, deliver(store.newSession(existing.id).token, st.flow, st.ret, setSession)];
        } catch (e) {
          return [e instanceof StoreError ? e.status : 502, authErrorPage(e instanceof StoreError ? e.message : 'The sign-in service could not be reached.')];
        }
        // New here: finish the account on the site (the age rules need a date of birth).
        const finish = rand();
        const suggest = who.suggest.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32);
        pending.set(finish, { identity: { provider: who.provider, subject: who.subject, email: who.email }, name: suggest, flow: st.flow, ret: st.ret, at: now() });
        return [302, new Redirect(`/account?finish=${finish}`)];
      },
    ],
    [
      'GET',
      /^\/api\/auth\/finish\/([A-Za-z0-9_-]{20,64})$/,
      ({ params }) => {
        const f = pending.get(params[0]!);
        if (!f) throw new StoreError(404, 'This sign-in has expired. Go back and sign in again.');
        return [200, { provider: f.identity.provider, email: f.identity.email, name: f.name, app: !!f.flow }];
      },
    ],
    [
      'POST',
      /^\/api\/auth\/finish$/,
      async ({ body }) => {
        const b = (await body()) as Record<string, unknown>;
        const f = pending.get(String(b['finish'] ?? ''));
        if (!f) throw new StoreError(404, 'This sign-in has expired. Go back and sign in again.');
        const str = (k: string, max: number) => (b[k] ? String(b[k]).slice(0, max) : undefined);
        const a = await online.signUp({
          name: String(b['name'] ?? '').slice(0, 40),
          kind: String(b['kind'] ?? '') as 'student' | 'educator' | 'school',
          dob: str('dob', 10),
          display: str('display', 40),
          classCode: str('classCode', 20),
          schoolName: str('schoolName', 120),
          identity: f.identity,
        });
        pending.delete(String(b['finish']));
        const s = store.newSession(a.id);
        if (f.flow) flows.set(f.flow, { token: s.token, at: now() });
        return [201, { token: s.token, expires: s.expires, me: online.me(a), app: !!f.flow, return: f.ret }];
      },
    ],
    [
      'POST',
      /^\/api\/auth\/exchange$/,
      async ({ body }) => {
        const code = String(((await body()) as { code?: unknown }).code ?? '');
        const c = codes.get(code);
        codes.delete(code);
        if (!c || now() - c.at > TEN_MIN) throw new StoreError(400, 'That sign-in has expired. Try again.');
        return [200, { token: c.token }];
      },
    ],
    [
      'POST',
      /^\/api\/auth\/poll$/,
      async ({ body }) => {
        sweep();
        const flow = String(((await body()) as { flow?: unknown }).flow ?? '');
        if (!FLOW_RULE.test(flow)) throw new StoreError(400, 'Not a sign-in from Tariro Studio.');
        const r = flows.get(flow);
        if (!r) return [200, { waiting: true }];
        flows.delete(flow);
        return [200, { token: r.token }];
      },
    ],

    // ── forgotten passwords (accounts with an email address)
    [
      'POST',
      /^\/api\/password\/forgot$/,
      async ({ req, body }) => {
        if (!opts.mailer) throw new StoreError(503, 'Password resets by email are not set up on this server. Ask your teacher or the person who runs it.');
        const email = String(((await body()) as { email?: unknown }).email ?? '').trim();
        if (!EMAIL_RULE.test(email.toLowerCase())) throw new StoreError(400, 'Check the email address.');
        // At most 3 links an hour for one address, from one place.
        const key = `${email.toLowerCase()}|${req.socket.remoteAddress ?? ''}`;
        const recent = (resetTries.get(key) ?? []).filter((t) => now() - t < 3600_000);
        if (recent.length >= 3) throw new StoreError(429, 'Too many tries. Wait an hour, then try again.');
        resetTries.set(key, [...recent, now()]);
        const r = store.startReset(email);
        if (r) {
          const link = `${base(req)}/account?reset=${r.token}`;
          await opts.mailer.send(
            r.email,
            'Reset your Tariro password',
            `Hello ${r.account.name},\n\nSomeone asked to reset the password of your Tariro account. To choose a new one, open this link within an hour:\n\n${link}\n\nIf it was not you, ignore this email: your password stays the same.\n\nTariro Studio`,
          );
        }
        // The same answer whether or not an account has that email.
        return [200, { ok: true }];
      },
    ],
    [
      'POST',
      /^\/api\/password\/reset$/,
      async ({ body }) => {
        const b = (await body()) as { token?: unknown; password?: unknown };
        const a: Account = await store.finishReset(String(b.token ?? ''), String(b.password ?? ''));
        const s = store.newSession(a.id);
        return [200, { token: s.token, expires: s.expires, me: online.me(a) }];
      },
    ],
  ];
}

/** A safe page saying something went wrong during a sign-in (for errors before the site can show them). */
export const authErrorPage = (message: string) => html('Sign-in', `<h1>That did not work</h1><p>${esc(message)}</p><p>Go back to Tariro Studio and try again.</p>`);
