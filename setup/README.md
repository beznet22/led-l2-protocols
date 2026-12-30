# setup/ — LED Wall setup app (TypeScript)

Compiled replacement for the bash `led-wall-setup` installer. One exe does
install / update / reset / uninstall, plus the HDMI EDID timing steps
(the generator in `obs/tools/edid_override.ts` is bundled in).

| File | Role |
|---|---|
| `main.ts` | CLI flags/menu, OBS profile+collection install, backups, shortcuts, self-update (rename-swap) |
| `paths.ts` | Windows path resolution + `LED_*` test env overrides |
| `prompts.ts` | zero-dependency readline prompts |
| `edid.ts` | EDID apply/reset: self-elevation (`edid-apply`/`edid-reset`), `reg.exe` import, `pnputil` driver restart |
| `setup.test.ts` | parity tests vs the bash flows (temp-folder install/fresh/uninstall) |

Run from source: `bun run setup/main.ts [--update|--fresh|--uninstall] [--dry-run]`
Build the exe: `bun compile --trim setup/main.ts --outfile led-wall-setup.exe`
(AOT + trim: ~70 MB vs ~155 MB for `bun build --compile`; use `--no-aot` as rollback.)

The bash `led-wall-setup` at repo root remains as a readable fallback for
one release cycle (v1.2.0); the release zip no longer bundles PortableGit.
