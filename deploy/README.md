# Deployment

https://studio.omorfotech.co.zw is deployed by `.github/workflows/deploy.yml` on every push to `master`.
It needs the repository secrets `SERVER_HOST`, `SERVER_USER` and `SERVER_SSH_KEY`.

| On the server | What it holds |
|---|---|
| `/opt/tariro-studio` | The built server, web app and website. Replaced by every deploy. |
| `/opt/tariro-data` | The database, `downloads/` (installers), `pcb-libraries/` (see below) and `env` (secrets). A deploy changes only the sign-in keys in `env`. Back it up. |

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

## The PCB Designer's part libraries (once)

PCB projects online work without them, but only the starter parts can be placed. To add every symbol and footprint
(about 450 MB on disk), open the repository on GitHub: **Actions → Install part libraries → Run workflow**
(`.github/workflows/pcb-libraries.yml`). It needs 2 GB free, restarts Tariro and says whether the libraries are in use.
Or by hand on the server:

```bash
bash /opt/tariro-studio/deploy/pcb-libraries.sh /opt/tariro-data/pcb-libraries
pm2 restart tariro-server
```

`pm2 logs tariro-server` then says "component libraries from /opt/tariro-data/pcb-libraries". Another folder:
`TARIRO_PCB_LIBRARIES` in `env`. They can be fetched again, so a backup can leave them out.

PCB projects themselves are in the database: at most 150 MB for each account, history included, compressed.

## Optional settings

The Google, Facebook and GitHub sign-in keys come from the repository's secrets: each deploy writes them into a marked
block of `/opt/tariro-data/env` (`sign-in-keys.sh`). Add or change them in GitHub, then run the deploy again.

Put these in `/opt/tariro-data/env` yourself, then run `pm2 restart tariro-server`: `TARIRO_SMTP_URL`, `TARIRO_MAIL_FROM`, `ANTHROPIC_API_KEY`
(the code agent also needs `@anthropic-ai/sdk` installed). See `docs/SIGN_IN_SETUP.md`.
