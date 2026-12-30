# LED L2 Protocol Catalog (`led-l2-protocols`)

Open, vendor-agnostic catalog of raw **Layer 2 Ethernet LED display protocols**: capture/analyse the traffic between a proprietary sending processor and its receiving cards, then provision cards, stream 60 Hz media and poll telemetry directly from a laptop NIC (`bun:ffi` → Npcap `wpcap.dll`) without the processor.

- **Runtime:** native Windows + **Bun** (TypeScript, zero Python).
- **Current target:** `devices/aowe/f500/` — NovaStar **Nova ProHD (CMS130)** processor driving AOWE F500 receiving cards (stored layout: **2304 × 512 px**, 2 ports × 18 cabinets; one cabinet is attached on logical port 0 for single-cabinet RE — see [`devices/aowe/f500/single_cabinet.md`](devices/aowe/f500/single_cabinet.md)).
- **Blueprint / workflow:** [`docs/BLUEPRINT.md`](docs/BLUEPRINT.md) · **Handoff & setup runbook:** [`docs/HANDOFF.md`](docs/HANDOFF.md) · **Hardware facts:** [`devices/aowe/f500/hardware_topology.md`](devices/aowe/f500/hardware_topology.md)

## Guardrails

1. **Never** print raw packet hex, `tshark -V`, or `tshark -T json` to stdout. Capture to `captures/<vendor>/<model>/*.pcapng` and inspect only via `core/query_pcap.ts` (≤ 30 lines by default).
2. **Every live `tshark`/`dumpcap` capture passes `-c <packets>`** (the helpers also pass `-a duration:<sec>`), output to file only.
3. Do **not** touch the Wi-Fi adapter. LED-mode scripts refuse wireless adapters.
4. Write verified findings into `devices/<vendor>/<model>/protocol_spec.md`; run `/new` between phases.

## Environment (this machine)

| Component | Location / version |
|---|---|
| Bun | `C:\Users\oguch\.bun\bin\bun.exe` (1.5.0). In a fresh shell: `$env:Path = "$env:USERPROFILE\.bun\bin;$env:Path"` |
| Wireshark / tshark / dumpcap | `C:\Program Files\Wireshark\` (5.0.1) |
| Npcap | 1.90 — `C:\Windows\System32\Npcap\wpcap.dll` (`\Device\NPF_Loopback` available for tests) |
| `libusbK.dll` | `C:\Windows\System32\libusbK.dll` (needed for `@novastar/usb` to reach the CMS130; unsigned upstream binary) |
| Edge | `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe` (full-screen pattern display) |
| Capture NIC | `Ethernet 8` (Realtek USB FE, 100 Mbps — **not** Gigabit) → Npcap `\Device\NPF_{639BA941-B304-4947-9801-145B207BB7BD}`. **Disconnected / 0 bps even with the cabinet loop-out cabled** (cable good/seated, 2026-12-29 14:21): the AOWE F500 loop-out appears **Gigabit-only**, so single-cabinet capture needs a **USB Gigabit NIC** on the loop-out |

`@novastar/usb` only works while **NovaLCT is closed** (NovaLCT and its helpers hold the USB interface → `LIBUSB_ERROR_ACCESS`).

## Repository layout

```
core/                       shared engine (no device knowledge)
  wpcap_ffi.ts              bun:ffi → wpcap.dll: open/send/sendqueue/recv + pcapng reader/writer
  device_codec.ts           L2DeviceCodec / L2Transport / WallGeometry contracts + RGB helpers
  ether.ts                  Ethernet II / VLAN build+parse, MAC helpers, EtherType names, payload tags
  patterns.ts               deterministic test patterns → raw RGB24 + PNG (sharp)
  mock_codec.ts             synthetic codec for dry-run / loopback tests (NOT a real protocol)
  capture_util.ts           tsark discovery, bounded capture launcher, displays, Edge lookup
  query_pcap.ts             compact ≤30-line pcapng summaries (no payload bytes)
  capture_visuals.ts        full-screen pattern on secondary HDMI + bounded tshark capture
  capture_cold_boot.ts      processor power OFF→ON capture driver
  stream_engine.ts          generic 60 Hz streaming / --provision / --monitor engine
scripts/                    Windows host plumbing (not part of the engine)
  nic_led_mode.ps1          disable Windows protocol bindings on the capture NIC (keeps Npcap)
  nic_normal_mode.ps1       restore bindings from the snapshot
devices/aowe/f500/          CMS130 → AOWE F500 target
  backups/                  configuration backups + manifest (see below)
  backup_config.ts          read-only USB backup/export script
  verify_backups.ts         offline load/verify of every backup file
  read_topology.ts          read-only USB topology + live liveness probe
  topology_readback.json    latest live readback (2026-12-29: stored 18x2 36-card wall, 1 card responding on port 0)
  topology_readback_full_wall.json  earlier readback with all 36 cards answering (2026-12-29)
  test_topology.ts          status/plan/apply/restore temporary active 1/2/3-card test layouts (single-cabinet RE)
  test_layouts/             generated test .scr files (p0_chain_n1..n3, p0_offset-x, p0_offset-y)
  single_cabinet.md         single-cabinet capture runbook (loop-out capture, tests 1-4, restore)
  hardware_topology.md      wiring, port/chain layout, bandwidth, NIC bindings
  device.json               target metadata (NovaStar Nova ProHD / CMS130 → AOWE F500)
captures/                   captures (gitignored)
patterns/                   rendered patterns / previews (gitignored)
tests/core.test.ts          bun test suite (Ethernet, pcapng, query_pcap, patterns, mock codec, wpcap loopback)
tests/topology.test.ts      offline tests for test_topology.ts layout generation
.opencode/skills/tshark-l2  agent skill for bounded raw-L2 capture & inspection
docs/BLUEPRINT.md           master 5-phase workflow
docs/HANDOFF.md             setup runbook from the first machine's blockers/solutions
```

# Backups — `devices/aowe/f500/backups/`

Configuration read from the CMS130 over USB with a **read-only** session (`readOnly: true`; the library rejects every non-read request before transmission). NovaLCT was closed; 36/36 cards answered and the archive reports `readErrors: 0`.

| File | Size | What it is |
|---|---|---|
| `aowe_f500_screen.scr` | 1,182 B | Screen layout (`ScrConfig`): 1 screen, `ScanBoardCols=18`, `ScanBoardRows=2`, 36 cabinets of 128 × 256 px at their stored positions → wall 2304 × 512 |
| `rcfgx/s0p0k0.rcfgx` … `s0p1k17.rcfgx` | 36 files, 482 KB total | One per physical card: `s<sender>p<port>k<cardIndex>` (port 0 = top row, port 1 = bottom row; k0–k17 along each chain). Each has an `RCCB` (sendable register writes) + XML model |
| `aowe_f500.oscfg` | 485,083 B | Full NovaLCT-style archive (ZIP): `backup/screen.scr`, `backup/sender.cfg`, all 36 RCFGX files, `scrgxmap.map`, `checklist.json` (+ 36 more entries, 41 total). Address-mapped: archive names look like `0_0_0.rcfgx` |
| `backup_manifest.json` | 11,819 B | What was read and when: per-card target, file, bytes, elapsed ms, observed fields (Width 128, Height 256, DriverChipType 350, ScanType 16), any read errors; OSCFG readErrors list |
| `nic_bindings.json` | 551 B | Snapshot of the capture NIC's enabled bindings taken by `nic_led_mode.ps1`; consumed by `nic_normal_mode.ps1` |

### Why 36 `.rcfgx` files (not one)

All 36 files are **byte-unique** (36/36 distinct SHA-256). The model fields you would see in the XML editor match, but the compiled per-card payload differs: each card's RCCB carries its own flash topology / point / calibration data (e.g. `FlashPTopology.FlashPubTopology.BusNum` is 83 on some cards and 87 on others). Applying one card's file to another would overwrite that card's calibration/topology with the wrong values. Keep all 36; the single-file view is `aowe_f500.oscfg`.

### Verify the backups offline (no hardware, read-only)

```powershell
bun run devices/aowe/f500/verify_backups.ts
```

Loads `.scr`, all 36 `.rcfgx` and `.oscfg` through `@novastar/screen` and checks: 36 cabinets / 2304×512; every RCFGX has a sendable RCCB and re-encodes byte-identically; the archive maps 36/36 targets whose RCCB + XML model equal the local files; the manifest is finished, read-only, 0 read errors and every listed file size matches disk. Exits non-zero on any failure.

### Refresh the backups from the CMS130

Prerequisite: NovaLCT closed, CMS130 connected over USB, `libusbK.dll` present. The script opens the USB session `{ readOnly: true }`.

```powershell
bun run devices/aowe/f500/backup_config.ts                 # full backup (.scr + 36 .rcfgx + .oscfg + manifest)
bun run devices/aowe/f500/backup_config.ts --only 0,0,0    # one card smoke test (skips .oscfg)
bun run devices/aowe/f500/backup_config.ts --no-oscfg      # skip the full archive
bun run devices/aowe/f500/backup_config.ts --no-rcfgx      # .scr (+ .oscfg unless --no-oscfg) only
```

A full run takes ~40 s (each card read ≈ 0.55 s; the OSCFG export reads all cards again). If one card throws a transient `ReadCorrectionDataToScan` error, rerun — the manifest records `error` per target; a clean run has 0 errors.

### Load the backups in code (read-only)

All `load…` functions are synchronous and need no device:

```ts
import {
  loadScreenConfig, loadReceivingCardConfig, loadOscfg,
  getScreenCabinets, getReceivingCardParameters,
} from '@novastar/screen';

// 1) Screen layout (.scr) → cabinets with zero-based addresses + grid positions
const layout = loadScreenConfig('devices/aowe/f500/backups/aowe_f500_screen.scr');
const cabinets = getScreenCabinets(layout.screens[0]!);          // 36 entries
// { sender, port, receivingCard, column, row, left, top, width: 128, height: 256 }

// 2) One receiving card (.rcfgx) → XML model + sendable RCCB
const card = loadReceivingCardConfig('devices/aowe/f500/backups/rcfgx/s0p0k8.rcfgx');
console.log(card.property.Width, card.property.Height);          // 128 256
console.log(card.property.StandardLedModuleProp?.DriverChipType); // 350
card.binary;                                                     // Buffer | undefined (undefined = XML-only, not sendable)
getReceivingCardParameters(card);                                // register writes in the RCCB (34 records)

// 3) Whole archive (.oscfg) → layout + sender + address-mapped cards
const archive = loadOscfg('devices/aowe/f500/backups/aowe_f500.oscfg');
archive.screen?.screens.length;      // 1
archive.sender?.senderType;          // 'CMS130'
archive.receivingCards.length;       // 36  { filename, targets:[{sender,port,receivingCard}], config }
archive.readFailures.length;         // 0
```

Copy/authored card files can be produced with `saveReceivingCardConfig(path, card)`, `saveScreenConfig(path, layout)` and `saveOscfg(path, archive)` (or `decode…`/`encode…` for buffers). Editing RCFGX XML may require `{ discardBinary: true }` unless the edit is one of the supported ICN2053 brightness fields — see `node_modules/@novastar/screen/EDIT-RCFGX.md`. To restore edited XML, keep the original `.rcfgx` as the baseline for a new sendable config.

### Restore backups to hardware (WRITES — use with care)

> **Warning:** the calls below change the wall. Restoring flash (`persist`) writes SPI flash on the cards/sender; do it only with the wall under your control, never during a capture, and close NovaLCT first. USB sessions for writes are opened **without** `readOnly`.

Whole wallpaper backup (preflight first, then apply; persistence is opt-in):

```ts
import { ScreenConfigurator, loadOscfg } from '@novastar/screen';
import { usb, findUsbDevices } from '@novastar/usb';

const path = findUsbDevices()[0]!.path;
const session = await usb.open(path);                 // no readOnly for writes
try {
  const ctl = new ScreenConfigurator(session);
  await ctl.readTopology();                           // discover senders/targets first

  const archive = loadOscfg('devices/aowe/f500/backups/aowe_f500.oscfg');
  const options = {
    topology: true,                                   // apply embedded screen.scr (blank screen config)
    receivingCards: true,                             // apply all 36 mapped card files
    persist: { receivingCards: true, topology: true } // also save to sender/card flash (optional but needed to survive power cycle)
  };
  const plan = await ctl.preflightOscfgRestore(archive, options);   // no writes; lists target addresses
  console.log(plan.receivingCards);
  await ctl.restoreOscfg(archive, options);           // performs its own preflight, then writes
} finally {
  await usb.close(path);
}
```

The archive must be complete (`readFailures` empty) to use `receivingCards: true`; otherwise select files/targets explicitly (see `node_modules/@novastar/screen/OSCFG.md`). Sender metadata is preserved; `persist` runs only after all active writes succeed. Preflight rejects RCFGX files with embedded flash-write/erase commands and cards that don't support RCFGX. A transport error can leave earlier writes active.

Single card RCFGX restore (e.g. card 8 on port 0), with verification:

```ts
import { ScreenConfigurator, loadReceivingCardConfig } from '@novastar/screen';
const ctl = new ScreenConfigurator(session);
const target = { sender: 0, port: 0, receivingCard: 8 };
const config = loadReceivingCardConfig('devices/aowe/f500/backups/rcfgx/s0p0k8.rcfgx');
await ctl.applyReceivingCardConfig(target, config);       // active registers, ACK per write (no flash save)
const report = await ctl.verifyReceivingCardConfig(target, config);
console.log(report.status, report.skipped);               // 'match' expected; 'mismatch'/'incomplete' = investigate
await ctl.persistReceivingCardConfig(target);             // save current settings to SPI flash
```

Layout (`.scr`) only:

```ts
import { ScreenConfigurator, loadScreenConfig } from '@novastar/screen';
const ctl = new ScreenConfigurator(session);
await ctl.readTopology();
const layout = loadScreenConfig('devices/aowe/f500/backups/aowe_f500_screen.scr');
await ctl.applyTopology(layout);     // checks geometry/connections before writing
// inspect the wall, then:
await ctl.persistTopology(layout);   // store the layout in the sender's flash
```

Without this repo's code, the same files open in **NovaLCT**: load `aowe_f500.oscfg` via its backup/restore dialog, or `aowe_f500_screen.scr` as the screen configuration and individual `.rcfgx` files as receiving-card configs.

# Core engine CLI

All commands run from the repo root. `bun --help`-style usage: pass `--help` to any script.

## 1. Npcap / device checks

```powershell
bun run core/wpcap_ffi.ts                 # wpcap version + Npcap devices (bun:ffi, no tshark)
bun run core/stream_engine.ts --list-devices
```

## 2. `stream_engine.ts` — streaming / provisioning / telemetry

Codec plugins implement `L2DeviceCodec` (`core/device_codec.ts`); `--codec mock` is the built-in synthetic codec (chunked RGB frames, EtherType 0x88b5, broadcast), `--codec aowe/f500` resolves to `devices/aowe/f500/codec.ts` (written in Phase 4). The engine owns RGB media, 60 Hz pacing, NIC-mode scripts and raw transmission via `PcapHandle.sendQueue`. `encodeFrame(rgb, ctx)` returns the frames for **one** refresh tick of the full wall (`rows[0]` = top row = port 0, `rows[1]` = bottom row = port 1).

Wall geometry defaults to 18 × 2 cabinets of 128 × 256 px = **2304 × 512**; override with `--cols --rows --cabinet-w --cabinet-h`.

```powershell
# dry-run (no NIC, no NIC-mode scripts) — pipeline smoke test with the mock codec
bun run core/stream_engine.ts --codec mock --solid '#ff0000' --dry-run --frames 3
bun run core/stream_engine.ts --codec mock --sweep --dry-run --frames 4 --fps 60 --sweep-frames 2
bun run core/stream_engine.ts --codec mock --pattern cabinet-grid --dry-run --preview patterns/preview.png
bun run core/stream_engine.ts --codec mock --image .\frame.jpg --dry-run --preview patterns/frame.png
bun run core/stream_engine.ts --codec mock --provision --dry-run
bun run core/stream_engine.ts --codec mock --monitor --dry-run --polls 2

# live (elevated shell if NIC-mode scripts run; Npcap required; mock codec on loopback for a self-test)
bun run core/stream_engine.ts --codec mock --solid '#00ff00' --frames 90 --fps 30 `
    --iface '\Device\NPF_Loopback' --no-nic-mode
# live against the target plugin (once codec.ts exists):
bun run core/stream_engine.ts --codec aowe/f500 --sweep --fps 60 --iface '\Device\NPF_{GUID}' --adapter 'Ethernet 8'
bun run core/stream_engine.ts --codec aowe/f500 --frames-dir .\frames --fps 60 --iface '\Device\NPF_{GUID}'
bun run core/stream_engine.ts --codec aowe/f500 --provision --iface '\Device\NPF_{GUID}'
bun run core/stream_engine.ts --codec aowe/f500 --monitor --polls 5 --iface '\Device\NPF_{GUID}'
```

| Source | Description |
|---|---|
| `--solid <color>` | Named (`black, white, red, green, blue, gray50`) or `#RRGGBB` / `#RGB` |
| `--pattern <name>` | `top-left`, `bottom-right`, `cabinet-grid` (unique RGB tag per cabinet cell: `R=i&0xff, G=255-(i&0xff), B=0x80^((i>>8)&0x7f)`), solid names |
| `--image <file>` | Any sharp-readable image resized to the wall (`--fit fill|contain|cover`) |
| `--frames-dir <dir>` | Image sequence preloaded in RAM (≤ `--max-preload-mb`, default 512 MB) and looped at `--fps` |
| `--sweep` | Cycles `red → green → blue → white → gray50 → top-left → bottom-right → cabinet-grid` (`--sweep-frames` ticks each, default 1 s) |

Behaviour notes:
- `--frames 0` (default live) streams until **Ctrl+C**; the engine then closes the codec/handle and restores NIC normal mode. Dry-run defaults to 1 tick.
- Live runs without `--no-nic-mode` call `scripts/nic_led_mode.ps1 -AdapterName <adapter>` first and `scripts/nic_normal_mode.ps1` in `finally`. Both require an elevated PowerShell; if elevation is missing the run fails before touching the NIC.
- Live report: ticks, frames, bytes, achieved fps, avg wait/encode/send ms, and `pcap_stats` (`recv`, `drop`, `ifdrop`).
- Loopback quirk: Npcap's loopback device rejects unicast sends — the built-in mock codec sends to broadcast so it can be looped back.

## 3. `capture_visuals.ts` — visual pattern + bounded capture

Renders a pattern with `sharp` into `patterns/<target>/`, opens it full-screen with Edge `--kiosk` on the chosen display, and captures the mirrored NIC link with tshark (`-c <max-packets>` and `-a duration:<sec>` always).

```powershell
bun run core/capture_visuals.ts --list-displays
bun run core/capture_visuals.ts --list-patterns
bun run core/capture_visuals.ts --pattern red --iface '\Device\NPF_{GUID}' `
    --out captures/aowe/f500/02_red.pcapng --duration 3 --max-packets 200000
bun run core/capture_visuals.ts --pattern brightness-step --steps 255,128,255 --step-ms 1500 `
    --iface '\Device\NPF_{GUID}' --duration 6 --out captures/aowe/f500/09_brightness_step.pcapng
bun run core/capture_visuals.ts --pattern black --no-capture --allow-primary      # show only, no tshark
bun run core/capture_visuals.ts --pattern red --no-display --iface '\\Device\\NPF_Loopback' --duration 1   # capture only
```

Defaults: target `aowe/f500`, wall 18×2 cabinets of 128×256, capture 3 s / 200,000 packets, `--pre-capture-ms 1200`, `--settle-ms 2500`. With multiple monitors the first non-primary display is used unless `--display N` is given; with only the primary panel it refuses unless `--allow-primary` is passed. Also supports `--image <file>`, `image:<file>` pattern, `--frames-dir <dir> --fps 60` (video test), and `color:#RRGGBB`. Edge is killed when the capture ends; stale `capture_visuals` browser processes are killed with the parent tree.

## 4. `capture_cold_boot.ts` — processor power OFF → ON

```powershell
bun run core/capture_cold_boot.ts --iface '\Device\NPF_{GUID}' --out captures/aowe/f500/10_cold_boot.pcapng --duration 20 --max-packets 100000
```

Prompts: power OFF the processor → Enter → capture starts → power ON → Enter (or let the window end).

## 5. `query_pcap.ts` — compact pcapng summary (≤ 30 lines)

Native streaming pcapng parser (SHB/IDB/EPB/PB/SPB, per-interface timestamp resolution, truncated-tail tolerant). Prints only counts, histograms, MAC/EtherType/flow tables, printable 4-byte payload tags and optional inter-arrival stats — **never payload bytes**.

```powershell
bun run core/query_pcap.ts captures/aowe/f500/02_red.pcapng
bun run core/query_pcap.ts captures/aowe/f500/02_red.pcapng --gaps --packets 5 --max-lines 25
bun run core/query_pcap.ts captures/aowe/f500/02_red.pcapng --eth-type 0x88b5 --mac 00:34:cb:4c:00:00:03:ca
bun run core/query_pcap.ts captures/aowe/f500/02_red.pcapng --min-len 60 --max-len 1514 --json
```

| Option | Meaning |
|---|---|
| `--packets N` | List first N matching packets as one compact header line each (index, rel time, len, MACs, EtherType, tag) |
| `--eth-type T` | Filter by EtherType (hex `0x88b5` or decimal); VLAN-tagged frames use the inner EtherType |
| `--mac M` | Filter by src or dst MAC |
| `--min-len N` / `--max-len N` | Filter by original frame length |
| `--gaps` | Inter-arrival stats (us): n, min, median, p95, max, top 5 gaps |
| `--max-lines N` | Output line budget (default 30; extra lines collapsed into one `... suppressed` line) |
| `--json` | Single-line JSON summary for scripts instead of text |

## 6. NIC isolation scripts

```powershell
# elevated PowerShell
.\scripts\nic_led_mode.ps1 -AdapterName 'Ethernet 8'       # disable ms_tcpip/ms_tcpip6/ms_msclient/ms_server/ms_lldp/ms_lltdio/ms_rspndr/ms_pacer; keep nmap_npcap
.\scripts\nic_normal_mode.ps1 -AdapterName 'Ethernet 8'    # restore the bindings recorded in backups/nic_bindings.json
```

Both refuse Wi-Fi/wireless/Bluetooth adapter names. The current state is LED mode (only `nmap_npcap` enabled).

## 7. `devices/aowe/f500/test_topology.ts` — single-cabinet test layouts

Temporary active-layout driver for the single-cabinet reverse-engineering tests (full runbook: [`devices/aowe/f500/single_cabinet.md`](devices/aowe/f500/single_cabinet.md)). It writes **active** sender registers only (`applyTopology` / `restoreOscfg(..., { topology: true })`, never `persistTopology`): the stored 36-card 18×2 layout stays intact, `status`/readback still shows 36 cabinets, and a CMS130 power cycle reverts to the stored layout.

```powershell
bun run devices/aowe/f500/test_topology.ts status                    # read-only: stored layout + live responding cards (~20 s)
bun run devices/aowe/f500/test_topology.ts plan --layout chain --n 1 # offline .scr only → test_layouts/
bun run devices/aowe/f500/test_topology.ts apply --layout chain --n 1 # 1×1, card at x0 y0 (~47 Mbps)
bun run devices/aowe/f500/test_topology.ts apply --layout chain --n 2 # 2×1, k0 + virtual k1 (~94 Mbps)
bun run devices/aowe/f500/test_topology.ts apply --layout chain --n 3 # 3×1, k0 + virtual k1,k2 (~142 Mbps)
bun run devices/aowe/f500/test_topology.ts apply --layout offset-x    # 1×1, card at X=128
bun run devices/aowe/f500/test_topology.ts apply --layout offset-y    # 1×1, card at Y=256
bun run devices/aowe/f500/test_topology.ts restore                   # active layout back to the 36-card wall (topology only)
```

Layouts are built offline from `backups/aowe_f500_screen.scr` (18×2, 36 regions) and saved under `devices/aowe/f500/test_layouts/`. NovaLCT and its helpers must be closed (USB is exclusive). With the single attached cabinet every layout applies cleanly and the live probe reports `responding 1/N [k0]`; the capture point is the cabinet's second RJ45 (loop-out) → a laptop **USB Gigabit NIC** (the 100 Mbps FE `Ethernet 8` did not link with the loop-out; no switch/TAP needed when connected directly).

# Tests & validation

```powershell
bun test                                          # 29 tests in 2 files: ether, patterns/sharp, pcapng, query_pcap, mock codec, capture guardrails, wpcap loopback, test layouts
bun check                                         # typecheck (tsc via bun)
bun build --no-bundle core/*.ts devices/aowe/f500/*.ts --outdir "$env:TEMP\led_build"   # syntax/transpile gate from BLUEPRINT Phase 1
bun run devices/aowe/f500/verify_backups.ts       # offline backup load/verify
```

The wpcap loopback test opens `\Device\NPF_Loopback`, sends a broadcast frame via `pcap_sendqueue_transmit` + `pcap_sendpacket`, receives it through `pcap_next_ex`, and skips cleanly when Npcap is absent.

# Target facts (aowe/f500)

- **Topology:** CMS130 (MAC `00:34:cb:4c:00:00:03:ca`, model 25135, 2 ports, `maxPackageSize` 256, 60 Hz) → port 0 = top row, single chain of 18 cards (x 0–2304, y 0–256); port 1 = bottom row, single chain of 18 cards (x 0–2304, y 256–512). 36/36 cards online. See `devices/aowe/f500/hardware_topology.md`.
- **Bandwidth:** 47.2 Mbps per cabinet, **~849 Mbps per port/row** raw RGB888 @ 60 Hz, **1.70 Gbps** whole wall — one Gigabit NIC captures one row at a time; both rows need two Gigabit NICs (or sequential captures).
- **Planned capture matrix (Phase 2):** `captures/aowe/f500/01_black.pcapng` … `15_cabinet_telemetry.pcapng` as listed in `docs/BLUEPRINT.md`. Each video capture is one full wall refresh stream (both ports = 1.70 Gbps) or a single row depending on the capture NIC count.

# Status

- **Phase 0 complete on this machine:** toolchain installed (Bun 1.5.0, Wireshark 5.0.1, Npcap 1.90, libusbK), repo scaffolded, capture NIC isolated (`Ethernet 8`, 100 Mbps FE), topology readback, backups verified, core engine implemented and self-tested.
- **Target identity resolved:** NovaStar **Nova ProHD** controller (`USB@1-4.3`), **CMS130** sender (model 25135, MAC `00:34:cb:4c:00:00:03:ca`), **AOWE F500** receiving cards. The device directory stays `devices/aowe/f500/`; `device.json` records `"product": "Nova ProHD"`.
- **Current wall state (2026-12-29):** one cabinet is physically connected to the CMS130 back port labelled "1" = logical `sender0:port0` card 0; logical port 0 live liveness is **1/18** responding (first missing k1), port 1 **0/18**. The stored layout is still the full 36-card 18×2 wall (`topology_readback.json`; the all-cards readback is kept in `topology_readback_full_wall.json`). `Ethernet 8` (100 Mbps FE, LED mode) is **Disconnected / 0 bps** with the cabinet loop-out cabled (cable confirmed good/seated, adapter PnP-OK) — the loop-out appears **Gigabit-only**.
- **Single-cabinet RE ready:** `test_topology.ts` (`status`/`plan`/`apply`/`restore`) and `single_cabinet.md`; all layouts (`chain --n 1/2/3`, `offset-x`, `offset-y`) and `restore` were rehearsed on the CMS130 with the single cabinet and only active registers are written (stored layout untouched; power cycle reverts). Active layout is currently `p0_chain_n1`.
- **Not yet done / blocked:** Test 1 capture awaits a **USB Gigabit NIC** on the cabinet loop-out (direct into a laptop USB 3 port, not the hub; Tests 2 and 4 follow; Test 3 needs a second cabinet). A plain non-mirroring switch will not work; full-wall Phase 2 captures need a **Gigabit capture NIC** plus a **Gigabit TAP or mirror/SPAN switch** (18-card row ≈ 849 Mbps, wall ≈ 1.70 Gbps). Raw vs compressed stream is unknown until the first capture; Phase 1 `capture_control.ts` + `codec.ts` (needs captures to derive framing). Alternatively hand off single-cabinet tests to a laptop with a built-in Gigabit Ethernet port (see `docs/HANDOFF.md` §3.6).
- **Next:** run `devices/aowe/f500/single_cabinet.md` §0–§2; see `docs/HANDOFF.md` for setup blockers/solutions and the continuation roadmap.
