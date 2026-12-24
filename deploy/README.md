# Deployment

https://studio.omorfotech.co.zw is deployed by `.github/workflows/deploy.yml` on every push to `master`.
It needs the repository secrets `SERVER_HOST`, `SERVER_USER` and `SERVER_SSH_KEY`.

| On the server | What it holds |
|---|---|
| `/opt/tariro-studio` | The built server, web app and website. Replaced by every deploy. |
| `/opt/tariro-data` | The database, `downloads/` (installers) and `env` (secrets). Never touched by a deploy. Back it up. |

The server runs under PM2 as `tariro-server` on `127.0.0.1:8787`, behind nginx (`nginx.conf`).

## First-time setup (once, as root)

```bash
install -d -o omorfo -g omorfo /opt/tariro-studio /opt/tariro-data /opt/tariro-data/downloads
cp nginx.conf /etc/nginx/sites-available/tariro
ln -s /etc/nginx/sites-available/tariro /etc/nginx/sites-enabled/tariro
nginx -t && systemctl reload nginx
certbot --nginx -d studio.omorfotech.co.zw --redirect
```

## Accounts

```bash
cd /opt/tariro-studio
TARIRO_PARTS_DATA=/opt/tariro-data node packages/server/dist/cli.js add-account NAME admin
```

## Optional settings

Put these in `/opt/tariro-data/env`, then run `pm2 restart tariro-server`: `TARIRO_GOOGLE_CLIENT_ID` and `_SECRET`,
`TARIRO_GITHUB_CLIENT_ID` and `_SECRET`, `TARIRO_SMTP_URL`, `TARIRO_MAIL_FROM`, `ANTHROPIC_API_KEY`
(the code agent also needs `@anthropic-ai/sdk` installed). See `docs/SIGN_IN_SETUP.md`.
