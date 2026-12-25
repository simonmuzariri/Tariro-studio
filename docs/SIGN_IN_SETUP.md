# Signing in with email, Google, Facebook and GitHub: setting up the server

**Tariro Studio online is only for people who are signed in.** Opening `/app/` signed out goes to the sign-in page and back again afterwards, and the server gives none of the app's files to anyone else. The rest of the site (docs, shop, downloads) is open, and the installed desktop and Android apps work without an account.

Tariro accounts can sign in six ways:

- **A username** and password, as before. This is the only way for under-13s and class seats.
- **An email address** and password. The email is optional at sign-up, for 13 and over.
- **Google**, for 13 and over, once its keys are set.
- **Facebook**, for 13 and over, once its keys are set.
- **GitHub**, for 13 and over, once its keys are set.
- **A reset link by email** for a forgotten password, once email sending is set.

A button for Google, Facebook or GitHub appears only when its two keys are set, and resets are offered only when email sending is set. The rest works with no setup.

All of this is set with environment variables on the Tariro server (`node packages/server/dist/cli.js serve`), for example in its systemd unit or `.env` file. Keep the secrets out of the repository.

## 1. The server's public address

```
TARIRO_PUBLIC_URL=https://tariro.example.org
```

This is the address people type to reach the site, with no slash at the end. Google, Facebook, GitHub and the reset emails send people back to it, so it must be the real public address, behind HTTPS.

## 2. Google

1. Open the [Google Cloud console](https://console.cloud.google.com/), and make a project for Tariro, or choose one.
2. Under **APIs & Services → OAuth consent screen**:
   - Choose External.
   - Give the app name (Tariro Studio), a support email, the logo, and the addresses of the privacy policy (`/privacy`) and the terms (`/terms`).
   - Add the scopes `openid`, `email` and `profile`.
   - Publish it when you are ready. While it is in testing, only the test users you list can sign in.
3. Under **APIs & Services → Credentials**, choose **Create credentials → OAuth client ID**, with the type **Web application**.
   - **Authorised redirect URI:** `https://tariro.example.org/api/auth/google/callback`
4. Copy the client ID and the secret into:

```
TARIRO_GOOGLE_CLIENT_ID=…apps.googleusercontent.com
TARIRO_GOOGLE_CLIENT_SECRET=…
```

## 3. GitHub

1. Open GitHub's **Settings → Developer settings → OAuth Apps → New OAuth App**. Use the organisation's settings if Omorfo Tech Labs has a GitHub organisation.
2. Fill in:
   - **Homepage URL:** `https://tariro.example.org`
   - **Authorization callback URL:** `https://tariro.example.org/api/auth/github/callback`
3. Create the app, then make a client secret.

```
TARIRO_GITHUB_CLIENT_ID=…
TARIRO_GITHUB_CLIENT_SECRET=…
```

## 4. Facebook

1. Open [Meta for Developers](https://developers.facebook.com/apps/) and create an app that signs people in with **Facebook Login**.
2. In the app's settings for Facebook Login, under **Valid OAuth Redirect URIs**, add:
   - `https://tariro.example.org/api/auth/facebook/callback`
3. Make sure the app may ask for the `public_profile` and `email` permissions.
4. Under **App settings → Basic**, fill in the app's domain, the privacy policy address (`https://tariro.example.org/privacy`), the terms (`/terms`) and how people ask for their data to be deleted (`/privacy#delete`). Meta asks for these before the app can go live.
5. Copy the **App ID** and **App secret** into:

```
TARIRO_FACEBOOK_CLIENT_ID=…
TARIRO_FACEBOOK_CLIENT_SECRET=…
```

6. Switch the app to **Live**. Until then only people with a role in the Meta app can sign in. Meta may ask to verify the business first.

Some Facebook accounts share no email (they joined with a phone number, or said no). They can still sign in; Tariro just has no email for them.

## 5. Email for password resets

Any SMTP service works: the school's or company's mail server, Google Workspace, Microsoft 365, Mailgun, SendGrid, Amazon SES and so on.

```
TARIRO_SMTP_URL=smtps://user:password@smtp.example.org:465
TARIRO_MAIL_FROM=Tariro Studio <no-reply@example.org>
```

- `smtps://` (usually port 465) uses TLS from the start.
- `smtp://` (usually port 587) upgrades with STARTTLS. The server refuses to send if STARTTLS is not offered, so a password never goes in plain text.
- If the user name or password has `@`, `:` or `/` in it, write it URL-encoded, for example `%40` for `@`.

A reset link works once, within an hour. Asking again replaces the old link. The site says the same whether or not an account has that email, so it does not show who has an account. One address can ask at most 3 times an hour.

## 6. Check it

Restart the server, then open `https://tariro.example.org/api/auth/providers`. It should say:

```
{"google":true,"github":true,"facebook":true,"email":true,"reset":true}
```

for what you set up. The site's account page and Tariro Studio's sign-in then show the buttons and the "Forgotten your password?" link.

## How it behaves

- **The first time with Google, Facebook or GitHub**, the site asks for:
  - a username;
  - student, educator or school;
  - for students and educators, a date of birth.

  Under 13 is refused there, as it is for an email. After that, the button signs the person straight in.
- **The desktop and Android apps** open the system browser for Google, Facebook or GitHub, and carry on by themselves once the sign-in is done.
- **Accounts are never joined by email address alone.** If someone signed up with an email and a password, then presses "Continue with Google" with the same email, they are told to sign in with their password. The email typed at sign-up was never checked, so joining the accounts could give one person's account to someone else.
- **Accounts made with Google, Facebook or GitHub have no password.** They can only sign in with that button.
- **The session cookie.** Signing in gives the browser one cookie, `tariro_session`. It only lets that browser load the app at `/app/`; the API ignores it. It lasts 30 days like the session, pages cannot read it, and it is sent only over HTTPS when `TARIRO_PUBLIC_URL` starts with `https://`. Signing out removes it.
- **A server with no website** (`TARIRO_WEB_ROOT` without `TARIRO_SITE_ROOT`) serves the app's own sign-in screen at `/`. The app does not open until someone signs in, but its files can be downloaded, because that screen is part of them. Set `TARIRO_SITE_ROOT` on a public server.
