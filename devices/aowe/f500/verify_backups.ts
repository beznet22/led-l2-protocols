/**
 * Offline verification of the aowe/f500 backup files (no USB, no hardware, read-only).
 *
 * Loads every file in devices/aowe/f500/backups/ through the public `@novastar/screen`
 * loaders and checks it can be understood and re-encoded:
 *   - aowe_f500_screen.scr        -> ScrConfig: 1 screen, 36 cabinets across 18x2 cells
 *   - rcfgx/s0pP_kK.rcfgx (36x)   -> ReceivingCardConfig: byte-exact encode(), sendable RCCB present
 *   - aowe_f500.oscfg             -> OscfgConfig: 36 mapped cards, 0 readFailures, matches local files
 *   - backup_manifest.json        -> recorded read errors / file sizes
 *
 * Usage: bun run devices/aowe/f500/verify_backups.ts
 * Exits non-zero if any check fails. Prints a compact report (no raw XML/hex).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  getReceivingCardParameters,
  getScreenCabinets,
  loadOscfg,
  loadReceivingCardConfig,
  loadScreenConfig,
} from '@novastar/screen';

const dir = join(import.meta.dir, 'backups');
const rcfgxDir = join(dir, 'rcfgx');
const failures: string[] = [];
const fail = (msg: string) => {
  failures.push(msg);
  console.log(`  FAIL ${msg}`);
};
const hex = (n: number) => `0x${n.toString(16)}`;

// 1) Screen layout (.scr)
console.log('== aowe_f500_screen.scr ==');
const scr = loadScreenConfig(join(dir, 'aowe_f500_screen.scr'));
console.log(`  screens=${scr.screens.length}`);
let scrCabinets: ReturnType<typeof getScreenCabinets> = [];
for (const [i, s] of scr.screens.entries()) {
  const cabs = getScreenCabinets(s);
  scrCabinets = scrCabinets.concat(cabs);
  // Simple screen layouts don't carry ScanBoardCols/Rows; only standard/complex layouts do.
  const grid = s as { ScanBoardCols?: number; ScanBoardRows?: number };
  const cols = grid.ScanBoardCols ?? Math.max(0, ...cabs.map((c) => c.column + 1));
  const rows = grid.ScanBoardRows ?? Math.max(0, ...cabs.map((c) => c.row + 1));
  const width = Math.max(...cabs.map((c) => c.left + c.width), 0);
  const height = Math.max(...cabs.map((c) => c.top + c.height), 0);
  console.log(`  screen[${i}]: ScanBoardCols=${cols} ScanBoardRows=${rows} cabinets=${cabs.length} wall=${width}x${height}`);
  if (cabs.length !== cols * rows) fail(`scr screen[${i}]: ${cabs.length} cabinets != ${cols}*${rows}`);
  const sizes = new Set(cabs.map((c) => `${c.width}x${c.height}`));
  console.log(`  cabinet pixel sizes: ${[...sizes].join(', ')}`);
}
if (scr.screens.length !== 1) fail(`scr: expected 1 screen, got ${scr.screens.length}`);
if (scrCabinets.length !== 36) fail(`scr: expected 36 cabinets, got ${scrCabinets.length}`);

// 2) Per-card RCFGX files
console.log('== rcfgx/ ==');
const rcfgxFiles = existsSync(rcfgxDir) ? readdirSync(rcfgxDir).filter((f) => f.endsWith('.rcfgx')).sort() : [];
const seenShapes = new Map<string, number>();
let sendable = 0;
let byteExact = 0;
for (const file of rcfgxFiles) {
  const full = join(rcfgxDir, file);
  const raw = readFileSync(full);
  try {
    const cfg = loadReceivingCardConfig(full);
    const prop = cfg.property;
    const bin = cfg.binary;
    const params = getReceivingCardParameters(cfg);
    if (bin) sendable++;
    else fail(`${file}: no sendable RCCB binary (XML-only)`);
    if (cfg.encode().equals(raw)) byteExact++;
    else fail(`${file}: encode() is not byte-identical to the file`);
    if (params.length === 0) fail(`${file}: RCCB has 0 parameter records`);
    const shape = `${prop.Width}x${prop.Height} driver=${prop.StandardLedModuleProp?.DriverChipType} scan=${prop.StandardLedModuleProp?.ScanType}`;
    seenShapes.set(shape, (seenShapes.get(shape) ?? 0) + 1);
  } catch (err) {
    fail(`${file}: ${err instanceof Error ? err.message : String(err)}`);
  }
}
console.log(`  files=${rcfgxFiles.length} sendableRccb=${sendable} byteExact=${byteExact}`);
for (const [shape, count] of seenShapes) console.log(`  observed ${shape}: ${count} card(s)`);
if (rcfgxFiles.length !== 36) fail(`rcfgx: expected 36 files, got ${rcfgxFiles.length}`);
const expectedNames = [...Array(18).keys()].flatMap((k) => [`s0p0k${k}.rcfgx`, `s0p1k${k}.rcfgx`]);
for (const name of expectedNames) if (!rcfgxFiles.includes(name)) fail(`missing ${name}`);

// 3) Full OSCFG archive
console.log('== aowe_f500.oscfg ==');
const oscfg = loadOscfg(join(dir, 'aowe_f500.oscfg'));
console.log(`  screens=${oscfg.screen?.screens.length ?? 0} receivingCards=${oscfg.receivingCards.length} readFailures=${oscfg.readFailures.length} sender=${oscfg.sender?.senderType ?? '(none)'}`);
if (oscfg.readFailures.length !== 0) fail(`oscfg: ${oscfg.readFailures.length} read failure(s)`);
if (oscfg.receivingCards.length !== 36) fail(`oscfg: expected 36 receiving-card groups, got ${oscfg.receivingCards.length}`);
if ((oscfg.screen?.screens.length ?? 0) !== 1) fail('oscfg: missing embedded screen layout');
let oscfgMatches = 0;
let oscfgRccbExact = 0;
for (const group of oscfg.receivingCards) {
  const archiveBin = group.config.binary;
  const archiveProp = JSON.stringify(group.config.property);
  for (const t of group.targets) {
    const localName = `s${t.sender}p${t.port}k${t.receivingCard}.rcfgx`;
    const localPath = join(rcfgxDir, localName);
    if (!existsSync(localPath)) {
      fail(`oscfg target s${t.sender}p${t.port}k${t.receivingCard} (${group.filename}) has no local ${localName}`);
      continue;
    }
    oscfgMatches++;
    const local = loadReceivingCardConfig(localPath);
    // ZIP metadata can differ between the archive copy and the standalone file; compare the payload.
    if (archiveBin && local.binary && archiveBin.equals(local.binary) && archiveProp === JSON.stringify(local.property)) oscfgRccbExact++;
  }
}
console.log(`  mapped card targets matched to local rcfgx: ${oscfgMatches}/36 (identical RCCB + XML model: ${oscfgRccbExact})`);
if (oscfgMatches !== 36) fail(`oscfg: only ${oscfgMatches}/36 targets matched a local rcfgx`);
if (oscfgRccbExact !== 36) fail(`oscfg: only ${oscfgRccbExact}/36 archive cards match their local rcfgx payload`);

// 4) Manifest cross-check
console.log('== backup_manifest.json ==');
const manifestPath = join(dir, 'backup_manifest.json');
if (!existsSync(manifestPath)) {
  fail('backup_manifest.json missing');
} else {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    startedAt: string;
    finishedAt?: string;
    usbPath: string;
    readOnly?: boolean;
    rcfgx: Array<{ file?: string; bytes?: number; error?: string }>;
    oscfg?: { file?: string; bytes?: number; readErrors?: unknown[]; error?: string };
    scr?: { file?: string; bytes?: number };
  };
  const okRcfgx = manifest.rcfgx.filter((r) => !r.error && r.file);
  const badRcfgx = manifest.rcfgx.filter((r) => r.error);
  console.log(`  startedAt=${manifest.startedAt} finishedAt=${manifest.finishedAt ?? '(unfinished)'} usbPath=${manifest.usbPath} readOnly=${manifest.readOnly}`);
  console.log(`  rcfgx ok=${okRcfgx.length} failed=${badRcfgx.length}; oscfg readErrors=${manifest.oscfg?.readErrors?.length ?? 0}`);
  if (manifest.finishedAt === undefined) fail('manifest: run unfinished (no finishedAt)');
  if (manifest.readOnly !== true) fail('manifest: session was not read-only');
  if (badRcfgx.length > 0) fail(`manifest: ${badRcfgx.length} rcfgx read error(s)`);
  if ((manifest.oscfg?.readErrors?.length ?? 0) > 0) fail(`manifest: oscfg readErrors=${manifest.oscfg?.readErrors?.length}`);
  const listed = [...(manifest.scr ? [manifest.scr] : []), ...manifest.rcfgx.filter((r) => r.file), ...(manifest.oscfg?.file ? [manifest.oscfg] : [])];
  let sizeOk = 0;
  for (const entry of listed) {
    if (!entry.file) continue;
    const p = join(dir, entry.file);
    if (!existsSync(p)) fail(`manifest entry missing on disk: ${entry.file}`);
    else if (statSync(p).size !== entry.bytes) fail(`${entry.file}: size ${statSync(p).size} != manifest ${entry.bytes}`);
    else sizeOk++;
  }
  console.log(`  files verified on disk: ${sizeOk}/${listed.length}`);
}

console.log(`== result: ${failures.length === 0 ? 'OK — all backup files load and re-encode' : `${failures.length} failure(s)`} ==`);
if (failures.length > 0) process.exit(1);
