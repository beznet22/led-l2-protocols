/**
 * Read-only CMS130 topology probe over USB (NovaLCT-style USB@ path).
 * Opens the USB session with { readOnly: true } so writes are blocked.
 * Prints a compact summary (sender, ports, cabinets per chain, wall geometry)
 * plus a live read-only diagnostics summary (responding vs expected cards per port).
 *
 * Usage: bun run devices/aowe/f500/read_topology.ts [--out <file.json>]
 *   --out defaults to topology_readback.json (current state; the full 36-card wall snapshot
 *   from 2026-12-29 is kept in topology_readback_full_wall.json).
 */
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ScreenConfigurator, getScreenCabinets } from '@novastar/screen';
import { findUsbDevices, usb } from '@novastar/usb';

const devices = findUsbDevices();
console.log('usb devices:', devices.map((d) => d.path).join(', ') || '(none)');
if (devices.length === 0) process.exit(1);
const path = devices[0]!.path;

const session = await usb.open(path, { readOnly: true });
try {
  const ctl = new ScreenConfigurator(session);
  await ctl.readTopology();

  console.log('senders:', ctl.devices.length);
  for (const [i, d] of ctl.devices.entries()) {
    console.log(
      `  sender[${i}]`,
      JSON.stringify({
        model: d.model,
        name: d.name,
        mac: d.mac,
        portCount: d.portCount,
        maxPackageSize: d.maxPackageSize,
        fieldRate: d.fieldRate,
        dviSelect: d.dviSelect,
        hdEnable: d.hdEnable,
        videoSelect: d.videoSelect,
      }),
    );
  }

  const readback: {
    readAt: string;
    usbPath: string;
    senders: unknown[];
    screens: Array<{ scalars: Record<string, unknown>; cabinets: unknown[] }>;
    diagnostics?: unknown;
  } = { readAt: new Date().toISOString(), usbPath: path, senders: ctl.devices.map((d) => ({ ...d })), screens: [] };

  console.log('screens:', ctl.screens.length);
  for (const [i, s] of ctl.screens.entries()) {
    const scalars: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(s)) {
      if (v === null || ['number', 'string', 'boolean'].includes(typeof v)) scalars[k] = v;
    }
    console.log(`  screen[${i}] keys:`, Object.keys(s).join(','));
    console.log(`  screen[${i}] scalars:`, JSON.stringify(scalars).slice(0, 700));

    const cabs = getScreenCabinets(s);
    readback.screens.push({ scalars, cabinets: cabs });
    console.log(`  screen[${i}] cabinets:`, cabs.length);

    type G = { n: number; c0: number; c1: number; r0: number; r1: number; l0: number; l1: number; t0: number; t1: number; k0: number; k1: number };
    const groups = new Map<string, G>();
    for (const c of cabs) {
      const key = `sender${c.sender}:port${c.port}`;
      const g = groups.get(key) ?? { n: 0, c0: Infinity, c1: -Infinity, r0: Infinity, r1: -Infinity, l0: Infinity, l1: -Infinity, t0: Infinity, t1: -Infinity, k0: Infinity, k1: -Infinity };
      g.n++;
      g.c0 = Math.min(g.c0, c.column); g.c1 = Math.max(g.c1, c.column);
      g.r0 = Math.min(g.r0, c.row); g.r1 = Math.max(g.r1, c.row);
      g.l0 = Math.min(g.l0, c.left); g.l1 = Math.max(g.l1, c.left + c.width);
      g.t0 = Math.min(g.t0, c.top); g.t1 = Math.max(g.t1, c.top + c.height);
      g.k0 = Math.min(g.k0, c.receivingCard); g.k1 = Math.max(g.k1, c.receivingCard);
      groups.set(key, g);
    }
    for (const [key, g] of [...groups.entries()].sort()) {
      console.log(
        `    ${key}: cabinets=${g.n} cards=${g.k0}..${g.k1} gridCols=${g.c0}..${g.c1} gridRows=${g.r0}..${g.r1} px=${g.l0}..${g.l1} x ${g.t0}..${g.t1}`,
      );
    }
    const first = [...cabs].sort((a, b) => a.sender - b.sender || a.port - b.port || a.receivingCard - b.receivingCard).slice(0, 8);
    console.log('    first cards:', first.map((c) => `s${c.sender}p${c.port}k${c.receivingCard}@r${c.row}c${c.column}(${c.left},${c.top} ${c.width}x${c.height})`).join(' '));
  }

  // Live read-only liveness check: per-port responding vs expected cards.
  try {
    const report = await ctl.diagnoseScreen({ summary: true });
    for (const port of report.summary?.ports ?? []) {
      console.log(`  live sender${port.sender}:port${port.port}: responding=${port.respondingCards} expected=${port.expectedCards}`);
    }
    const cards = report.senders.flatMap((s) => s.receivingCards.map((c) => ({ sender: s.sender, ...c })));
    const failed = cards.filter((c) => c.status.outcome !== 'ok');
    console.log(`  live cards: ${cards.length} probed, ${failed.length} not-ok`);
    for (const c of failed.slice(0, 10)) {
      console.log(`    not-ok s${c.sender}p${c.target.port}k${c.target.receivingCard}: ${c.status.outcome}`);
    }
    readback.diagnostics = report;
  } catch (err) {
    console.log('  diagnostics failed:', err instanceof Error ? err.message : String(err));
  }

  const outIdx = process.argv.indexOf('--out');
  const outName = outIdx >= 0 && process.argv[outIdx + 1] ? process.argv[outIdx + 1]! : 'topology_readback.json';
  const outFile = resolve(import.meta.dir, outName);
  writeFileSync(outFile, JSON.stringify(readback, null, 2));
  console.log('readback written:', outFile);
} finally {
  await usb.close(path);
}
