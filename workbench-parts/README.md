# Workbench parts

The store for all workbench parts: the 3D models (`.glb`) the workbench draws.

The app imports them as `@workbench-parts/<name>.glb?url`. The alias is set in
`packages/app/vite.shared.ts`, which both the desktop and the web/Android builds use.
