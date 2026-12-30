/**
 * Read-only CMS130 configuration backup over USB.
 *
 * Writes into devices/aowe/f500/backups/:
 *   - aowe_f500_screen.scr        screen layout (DVI input, geometry, wiring)
 *   - rcfgx/s0_pP_kKK.rcfgx       one RCFGX (XML + sendable RCCB) per addressed card
 *   - aowe_f500.oscfg             full NovaLCT OSCFG archive (layout + receivers + sender cfg)
 *   - backup_manifest.json        what was read, when, read errors, file sizes
 *
 * Read-only session: the library rejects every non-read request before transmission.
 * NovaLCT must be closed (it holds the USB interface).
 *
 * Usage:
 *   bun run devices/aowe/f500/backup_config.ts                 # full backup
 *   bun run devices/aowe/f500/backup_config.ts --only 0,0,0    # one card smoke test (no oscfg)
 *   bun run devices/aowe/f500/backup_config.ts --no-oscfg      # skip full archive
 */
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ScreenConfigurator,
  getScreenCabinets,
  saveOscfg,
  saveReceivingCardConfig,
  saveScreenConfig,
} from '@novastar/screen';
import type { ReceivingCardTarget } from '@novastar/screen';
import { findUsbDevices, usb } from '@novastar/usb';

const args = process.argv.slice(2);
const onlyArg = args.find((a) => a.startsWith('--only='))?.slice('--only='.length) ?? (args.includes('--only') ? args[args.indexOf('--only') + 1] : undefined);
const skipOscfg = args.includes('--no-oscfg') || Boolean(onlyArg);
const skipRcfgx = args.includes('--no-rcfgx');

const backupsDir = join(import.meta.dir, 'backups');
const rcfgxDir = join(backupsDir, 'rcfgx');
mkdirSync(rcfgxDir, { recursive: true });

const devices = findUsbDevices();
if (devices.length === 0) {
  console.error('no NovaStar USB devices found');
  process.exit(1);
}
const path = devices[0]!.path;
const stamp = () => new Date().toISOString();
const log = (...parts: unknown[]) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...parts);
const fileInfo = (p: string) => ({ file: p.slice(backupsDir.length + 1), bytes: existsSync(p) ? statSync(p).size : 0 });

const manifest: {
  startedAt: string;
  finishedAt?: string;
  usbPath: string;
  readOnly: true;
  scr?: unknown;
  rcfgx: Array<{ target: ReceivingCardTarget; file?: string; bytes?: number; elapsedMs?: number; error?: string; observed?: Record<string, unknown> }>;
  oscfg?: { file?: string; bytes?: number; elapsedMs?: number; error?: string; readErrors?: unknown[]; fileList?: string[] };
} = { startedAt: stamp(), usbPath: path, readOnly: true, rcfgx: [] };

const session = await usb.open(path, { readOnly: true });
try {
  const ctl = new ScreenConfigurator(session);

  // 1) Screen layout -> .scr
  log('reading screen topology...');
  const topology = await ctl.readTopology();
  const scrFile = join(backupsDir, 'aowe_f500_screen.scr');
  saveScreenConfig(scrFile, topology);
  manifest.scr = { ...fileInfo(scrFile), at: stamp() };
  log('saved', fileInfo(scrFile).file, fileInfo(scrFile).bytes, 'bytes');

  // 2) Receiving cards -> per-card .rcfgx
  let targets: ReceivingCardTarget[] = [];
  if (!skipRcfgx) {
    if (onlyArg) {
      const [s, p, k] = onlyArg.split(',').map(Number);
      if (![s, p, k].every((n) => Number.isInteger(n) && Number(n) >= 0)) {
        throw new Error(`--only expects sender,port,card (e.g. 0,0,0); got "${onlyArg}"`);
      }
      targets = [{ sender: s!, port: p!, receivingCard: k! }];
    } else {
      const screen = ctl.screens[0];
      if (!screen) throw new Error('no screen found in topology (is the processor connected and configured?)');
      const cabs = getScreenCabinets(screen);
      targets = cabs
        .map((c) => ({ sender: c.sender, port: c.port, receivingCard: c.receivingCard }))
        .sort((a, b) => a.sender - b.sender || a.port - b.port || a.receivingCard - b.receivingCard);
    }
    log(`reading ${targets.length} receiving card(s)...`);
    for (const [i, target] of targets.entries()) {
      const label = `s${target.sender}p${target.port}k${target.receivingCard}`;
      const t0 = Date.now();
      try {
        const snapshot = await ctl.readReceivingCardConfig(target);
        const file = join(rcfgxDir, `${label}.rcfgx`);
        saveReceivingCardConfig(file, snapshot);
        const elapsedMs = Date.now() - t0;
        const obs = snapshot.observed as Record<string, unknown> | undefined;
        const observed = obs
          ? {
              Width: obs.Width,
              Height: obs.Height,
              ...((): Record<string, unknown> => {
                const mod = obs.StandardLedModuleProp as Record<string, unknown> | undefined;
                return mod ? { DriverChipType: mod.DriverChipType, ScanType: mod.ScanType } : {};
              })(),
            }
          : undefined;
        manifest.rcfgx.push({ target, ...fileInfo(file), elapsedMs, observed });
        log(`[${i + 1}/${targets.length}] ${label} -> ${statSync(file).size} bytes in ${(elapsedMs / 1000).toFixed(1)}s`);
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        manifest.rcfgx.push({ target, error, elapsedMs: Date.now() - t0 });
        log(`[${i + 1}/${targets.length}] ${label} FAILED (${((Date.now() - t0) / 1000).toFixed(1)}s): ${error}`);
      }
    }
  }

  // 3) Full NovaLCT-style archive (layout + all receivers + sender metadata) -> .oscfg
  if (!skipOscfg) {
    log('exporting full OSCFG archive (reads all addressed cards again)...');
    const t0 = Date.now();
    try {
      const backup = await ctl.exportOscfg();
      const oscfgFile = join(backupsDir, 'aowe_f500.oscfg');
      saveOscfg(oscfgFile, backup);
      const readErrors = (backup.readErrors ?? []).map((e) => ({ ...e }));
      manifest.oscfg = { ...fileInfo(oscfgFile), elapsedMs: Date.now() - t0, readErrors };
      log(`saved ${fileInfo(oscfgFile).file} (${statSync(oscfgFile).size} bytes) in ${((Date.now() - t0) / 1000).toFixed(1)}s; readErrors: ${readErrors.length}`);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      manifest.oscfg = { error, elapsedMs: Date.now() - t0 };
      log('OSCFG export FAILED:', error);
    }
  }
} finally {
  await usb.close(path);
}

manifest.finishedAt = stamp();
const failedRcfgx = manifest.rcfgx.filter((r) => r.error).length;
writeFileSync(join(backupsDir, 'backup_manifest.json'), JSON.stringify(manifest, null, 2));
log(`done: scr=${manifest.scr ? 'ok' : 'skip'} rcfgx=${manifest.rcfgx.length - failedRcfgx}/${manifest.rcfgx.length} ok oscfg=${manifest.oscfg ? (manifest.oscfg.error ? 'failed' : 'ok') : 'skip'}`);
