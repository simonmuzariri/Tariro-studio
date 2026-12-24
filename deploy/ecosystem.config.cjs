// PM2 process for the Tariro server. Secrets (Google/GitHub sign-in, SMTP, Claude key) go in
// /opt/tariro-data/env on the server, never in this file.
module.exports = {
  apps: [
    {
      name: 'tariro-server',
      cwd: '/opt/tariro-studio',
      script: 'packages/server/dist/cli.js',
      args: 'serve',
      node_args: '--env-file-if-exists=/opt/tariro-data/env',
      env: {
        HOST: '127.0.0.1',
        PORT: '8787',
        TARIRO_PUBLIC_URL: 'https://studio.omorfotech.co.zw',
        TARIRO_PARTS_DATA: '/opt/tariro-data',
        TARIRO_SITE_ROOT: '/opt/tariro-studio/packages/site/dist',
        TARIRO_WEB_ROOT: '/opt/tariro-studio/packages/app/out/web',
        TARIRO_DOWNLOADS: '/opt/tariro-data/downloads',
      },
      instances: 1,
      exec_mode: 'fork',
      max_memory_restart: '700M',
      restart_delay: 3000,
    },
  ],
};
