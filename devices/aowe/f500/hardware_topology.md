# Hardware Topology — `aowe/f500`

Recorded: 2026-12-29 (Phase 0, step 3). Host `SUNDAYPAULOGUCH` (Windows 11, build 26200).

## Toolchain

| Component | Version / location | Status |
|---|---|---|
| Bun | 1.5.0 — `C:\Users\oguch\.bun\bin\bun.exe` (user PATH) | installed (npm tarball `@oven/bun-windows-x64@1.5.0`; winget hung on this network) |
| TShark / dumpcap | 5.0.1 — `C:\Program Files\Wireshark\` | installed (silent `/S`) |
| Npcap | 1.90 — `C:\Windows\System32\Npcap\wpcap.dll`, `C:\Windows\System32\drivers\npcap.sys` | installed (interactive GUI; free build refuses `/S`) |
| `bun:ffi` → `wpcap.dll` | `pcap_lib_version()` = "Npcap version 1.90, based on libpcap version 1.10.7 (64-bit time_t)" | verified |
| libusbK bridge | `C:\Windows\System32\libusbK.dll` v3.1.0.0 (from `libusbK-3.1.0.0-bin.7z`, sha256 `38605D8D…D3FE7`; unsigned upstream binary) | added 2026-12-29 so `node-usb`/libusb 1.x can drive the CMS130's `libusb0.sys` driver |
| Edge | `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe` | present |

Npm deps (root `package.json`): `sharp@0.35.6`, `@novastar/native@3.4.0`, `@novastar/screen@3.5.0`,
`@novastar/serial@3.5.0`, `@novastar/usb@0.1.0`. `sharp` JPEG encode, `@novastar/serial`
(`listSerialPorts`), `@novastar/usb` (`findUsbDevices`), `@novastar/screen` all import and run under Bun.

## Capture NIC (isolated, LED mode)

| Field | Value |
|---|---|
| Windows adapter name | `Ethernet 8` |
| Description | Realtek USB FE Family Controller (RTL8152) |
| PnP ID | `USB\VID_0BDA&PID_8152\00E04C367588` |
| MAC | `00-E0-4C-36-75-88` |
| ifIndex | `12` |
| Interface GUID | `{639BA941-B304-4947-9801-145B207BB7BD}` |
| Npcap device | `\Device\NPF_{639BA941-B304-4947-9801-145B207BB7BD}` (`dumpcap -D` index 9) |
| Link | **Disconnected / 0 bps** — cabinet loop-out cabled and confirmed good/seated (2026-12-29 14:21 local); the RTL8152 FE never links with the F500 loop-out |
| Driver | Realtek 11.19.602.2025 |

**Single-cabinet capture attempt with this adapter — FAILED (2026-12-29 14:21):** with the cabinet
**loop-out** (second RJ45) cabled to `Ethernet 8` (cable confirmed good and seated), Windows kept reporting
`Disconnected` / `0 bps`; the adapter is PnP-OK and LED-mode bindings are intact, so the F500 loop-out
does not negotiate 100BASE-TX and **appears to be Gigabit-only**. A **USB Gigabit NIC** (RTL8153/RTL8156
class, direct into a laptop USB 3 port, not the hub) is required on the loop-out for single-cabinet
captures; the laptop NIC only listens (~47 Mbps raw for one 128×256 cabinet at 60 Hz). Do **not** put a
plain (non-mirroring) Gigabit switch in between: it filters the unicast video frames before the laptop port.

**Caveat:** this is a **Fast Ethernet (10/100 Mbps)** USB adapter, not Gigabit. It cannot capture an
18-card port row (~849 Mbps), cannot link with the F500 loop-out, and may bottleneck Phase 4 60 Hz
streaming; keep it for control-plane/fallback work only.

Binding state (snapshot: `devices/aowe/f500/backups/nic_bindings.json`):

- **LED mode (current):** only `nmap_npcap` enabled. Disabled: `ms_tcpip`, `ms_tcpip6`, `ms_msclient`,
  `ms_server`, `ms_lldp`, `ms_lltdio`, `ms_rspndr`, `ms_pacer`.
- **Normal mode:** the 8 bindings above re-enabled + `nmap_npcap`.
- Scripts: `scripts/nic_led_mode.ps1`, `scripts/nic_normal_mode.ps1` (both default `-AdapterName 'Ethernet 8'`,
  refuse Wi-Fi/wireless/Bluetooth names, require elevation). Round-trip LED → normal → LED tested OK.
- `Wi-Fi` was not modified.

## Attached LED controller

- **CMS130** controller, USB-attached through a **USB hub** (`Generic USB Hub`, PnP `USB\VID_214B&PID_7250`).
- Enumerates as **Nova ProHD** — PnP `USB\VID_0483&PID_5720` (STMicroelectronics VID), status OK.
- `@novastar/usb` `findUsbDevices()` → `{"path":"USB@1-4.3","busNumber":1,"deviceAddress":6}`
  (NovaLCT-style `USB@…` device; **not** a COM port). This is the control channel for Phase 1/2
  automation (`@novastar/usb` / `@novastar/screen`).
- `@novastar/serial` `listSerialPorts()` → 0 ports; no COM/serial devices present.
- **USB tree:** both the CMS130 (Nova ProHD) and the current USB FE NIC (`Ethernet 8`) hang off the
  same `Generic USB Hub` (`VID_214B&PID_7250`), which sits under the laptop's Intel USB 3.10 xHCI
  root hub. A replacement Gigabit NIC must be plugged **directly into a laptop USB 3 port**, not
  through this hub (a USB 2.0 hub caps throughput at ~300 Mbps, far below the 1 Gbps needed).
- **Identity resolved (2026-12-29):** controller **NovaStar Nova ProHD** (`USB@1-4.3`), sending processor
  **CMS130** (sender name/model 25135), receiving cards **AOWE F500** (128×256 px). The catalog path stays
  `devices/aowe/f500/` (no rename); `device.json` carries `"vendor": "NovaStar"`, `"product": "Nova ProHD"`,
  `"processor": "CMS130"`, `"receiving_card": "AOWE F500 (256x128)"`.
- **USB access notes:** the device is bound to the `libusb-win32`/`libusb0.sys` driver (driver 1.2.6.0);
  libusb 1.x reaches it only through `libusbK.dll` (placed in `System32`, see Toolchain). While
  **NovaLCT** (and helpers `MarsServerProvider`, `NovaMonitorManager`, `LCT_XCenter`, `marsproxy`) is
  running it holds the USB interface and `usb.open()` fails with `LIBUSB_ERROR_ACCESS`; close NovaLCT
  before probing. NovaLCT was closed on 2026-12-29 for the topology readback and left closed.

## CMS130 port / chain layout (read over USB, 2026-12-29)

Read-only probe (`devices/aowe/f500/read_topology.ts`, session opened with `{ readOnly: true }`); the
first readback (all 36 cards responding) is kept in `devices/aowe/f500/topology_readback_full_wall.json`,
the current live readback in `devices/aowe/f500/topology_readback.json`.

- **Sender[0]:** `CMS130` (model id `25135`), MAC `00:34:cb:4c:00:00:03:ca`, **2 Ethernet ports**,
  max packet size 256, `fieldRate` 60 Hz, `videoSelect` 0, `dviSelect`/`hdEnable` = 255 (unset/default).
- **Screen[0]:** UUID `6204f57d-e1e0-4d14-8e87-26c7ffa8a191`, `Type` 1, `VirtualMode` 0,
  `ScanBoardCols` 18, `ScanBoardRows` 2, origin (0,0).
- **36 cabinets, 2 chains of 18 — one chain per Ethernet port:**

  | Port | Chain (cards) | Grid | Pixels occupied | Physical row |
  |---|---|---|---|---|
  | **Port 0** | 18 cards, index 0–17 (single chain) | cols 0–17, row 0 | x 0–2304, y 0–256 | top row |
  | **Port 1** | 18 cards, index 0–17 (single chain) | cols 0–17, row 1 | x 0–2304, y 256–512 | bottom row |

  Card index = position in that port's chain: e.g. port 0 card 0 is grid col 0/row 0 at (0,0),
  port 0 card 17 is col 17/row 0 at (2176,0); port 1 card 17 is col 17/row 1 at (2176,256).
- **Live liveness check** (`diagnoseScreen({ summary: true })`, read-only): when all 36 cards were attached
  (first readback, `topology_readback_full_wall.json`) port 0 **18/18** and port 1 **18/18** responded.
- **Current physical state (2026-12-29 12:57Z readback / 14:10 local check):** only **one cabinet** is
  connected — user confirmed it is on the CMS130 back physical port labelled **"1"**, which maps to
  **logical `sender0:port0` card 0** (temp 46 °C, voltage 4.4 V). Live liveness: port 0 **1/18** responding
  (first missing k1), port 1 **0/18**. The stored layout in sender software space is still 18×2 / 36
  cabinets. Physical port "2" (logical port 1) is empty; do not daisy-chain a second cabinet until
  single-cabinet Tests 1/2/4 are captured.
- **Loop-out capture (no TAP/mirror needed for single-cabinet RE):** cabinet second RJ45 (loop-out) → laptop
  NIC (listens only). The first attempt with the 100 Mbps FE `Ethernet 8` did **not** link (loop-out
  appears Gigabit-only), so a **USB Gigabit NIC** is needed on the loop-out; no mirror switch/TAP is
  required when the NIC connects directly to the loop-out. `test_topology.ts` applies temporary
  active-only 1/2/3-card layouts and restores the active wall from `backups/aowe_f500.oscfg` without
  touching the stored layout; see `single_cabinet.md`.
- **Capture implication:** each port is a single Gigabit chain carrying 18 cabinets (589,824 px →
  **~849 Mbps** raw RGB888 @ 60 Hz). The whole wall is **1.70 Gbps across the two ports**, so one
  Gigabit capture NIC can capture **one row at a time**; capturing both rows simultaneously needs two
  Gigabit capture NICs (a single mirror port fed by both ports would be oversubscribed).

## Target wall

- **Wall model:** AOWE F500 — receiving card reported as **256 × 128 px**, 8-bit color, 60 Hz.
- **Layout (from the CMS130 readback):** 18 columns × 2 rows = **36 cabinets**, each cabinet occupying
  **128 px horizontally × 256 px vertically** in the stored layout → wall resolution **2304 × 512 px**
  (1,179,648 px). (Orientation differs from the `256×128` in `device.json`; pixel count is identical,
  so bandwidth is unchanged. Confirm physical orientation if it matters for visuals.)
- **Processor:** NovaStar **CMS130**, connected to the wall; cabinet link speed **1000 Mbps**.
- **Capacity check (raw RGB888, 60 Hz, `w*h*3*60`):**

  | Scope | Pixels | Raw 60 Hz bandwidth |
  |---|---|---|
  | 1 cabinet (128×256) | 32,768 | 47.2 Mbps |
  | 2 cabinets | 65,536 | 94.4 Mbps (over 100 Mbps usable) |
  | 6 cabinets | 196,608 | 283 Mbps |
  | 9 cabinets | 294,912 | 425 Mbps |
  | 18 cabinets (one port / one row) | 589,824 | 849 Mbps |
  | 36 cabinets (whole wall, both ports) | 1,179,648 | **1.70 Gbps** |

  Measured layout matches the capacity math: the wall splits into **two ports of 18 cabinets each**
  (849 Mbps per port at raw RGB888 60 Hz — fits a 1 Gbps chain), and 1.70 Gbps total.

**Bandwidth verdict:** the 100 Mbps capture NIC (`Ethernet 8`, RTL8152) is a **blocker for full-wall
captures** — the cabinet link is 1 Gbps and raw payload is 47–849 Mbps per chain. Full-wall Phase 2 needs a
**USB Gigabit NIC** (RTL8153/RTL8156 class, direct into a laptop USB 3 port, not the hub) plus a
**Gigabit-rated TAP or mirror/SPAN port**; 10/100 TAPs are not usable. The FE NIC is usable for the
~47 Mbps single-cabinet loop-out capture (once the loop-out link is confirmed at 100 Mbps) and for
control-plane/fallback work.

## Displays

- `Integrated Monitor` (laptop panel) + `Generic Monitor (HDMI)` — secondary HDMI output available
  for `core/capture_visuals.ts` full-screen Edge playback. At 2026-12-29 14:10 local
  `core/capture_visuals.ts --list-displays` reported only `[0] \\.\DISPLAY1 pos=0,0 size=1536x864 primary`;
  connect / enable the HDMI display or pass `--allow-primary` (used in the `single_cabinet.md` commands;
  harmless when an HDMI display is present, since the first non-primary display is preferred).

## Backups (`devices/aowe/f500/backups/`)

Exported 2026-12-29 over a read-only USB session by `devices/aowe/f500/backup_config.ts`
(36/36 cards, 0 read errors), verified offline by `devices/aowe/f500/verify_backups.ts`:

- `aowe_f500_screen.scr` (1,182 B) — layout: 1 screen, 18 × 2 grid, 36 cabinets of 128 × 256 px.
- `rcfgx/s0p0k0.rcfgx` … `s0p1k17.rcfgx` — 36 per-card files, 482 KB total; all 36 byte-unique
  (card-specific flash topology/point/calibration data), identical observed model fields
  (`Width 128`, `Height 256`, `DriverChipType 350`, `ScanType 16`).
- `aowe_f500.oscfg` (485,083 B) — single-file NovaLCT-style archive (41 entries; 36 mapped cards,
  0 read failures).
- `backup_manifest.json` — per-card targets, sizes, observed fields, read errors.
- `nic_bindings.json` — binding snapshot for `Ethernet 8` (consumed by `scripts/nic_normal_mode.ps1`).

See `README.md` for how to verify, load and restore these files.

## Open items before Phase 2

1. **Single-cabinet capture (blocked on capture NIC):** cabinet **loop-out** → 100 Mbps FE `Ethernet 8`
   did **not** link (stayed Disconnected/0 bps, cable confirmed good; loop-out appears Gigabit-only).
   Next: attach a **USB Gigabit NIC** to the loop-out (direct into a laptop USB 3 port, not the hub),
   put it in LED mode (`scripts/nic_led_mode.ps1 -AdapterName '<new name>'`, elevated), record its
   adapter name/GUID/Npcap device here and in `single_cabinet.md`, then run Tests 1 → 2 → 4 (Test 3 needs
   a second cabinet later). This resolves raw vs compressed stream, frame format, per-card slice mapping
   and loop-out behaviour. **No mirror switch/TAP is needed** when the Gigabit NIC connects directly to
   the loop-out; a plain non-mirroring switch would filter the unicast video frames.
2. **Backup config — RESOLVED (2026-12-29):** exported over USB and verified; 36 `.rcfgx`, `.scr`,
   `.oscfg`, manifest in `devices/aowe/f500/backups/` (see above).
3. **Full-wall capture path — BLOCKED on hardware:** no mirror-capable Gigabit switch/TAP and only a
   100 Mbps FE NIC. Needs a **USB Gigabit NIC** (direct into a laptop USB 3 port) plus a **Gigabit TAP or
   mirror/SPAN switch**; one 18-card row at a time (~849 Mbps), both rows in separate captures.
4. **CMS130 identity / port layout — RESOLVED (2026-12-29):** NovaStar Nova ProHD / CMS130 / AOWE F500;
   2 ports, one 18-card chain each in the stored layout; physical port "1" = logical port 0 (top row).
   Still to confirm on the wire: raw vs compressed stream, frame format, and physical port "2" ↔ logical
   port 1 mapping (expected when the full wall is recabled for Phase 2).
5. **Cabinet orientation:** stored layout is 128 px wide × 256 px tall; `device.json` says `"256x128"`.
   Same pixel count/bandwidth; confirm on the wire/visually if it matters for visuals.
