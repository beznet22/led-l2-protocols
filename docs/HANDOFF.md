# Handoff — LED L2 Protocol Catalog (`aowe/f500` / NovaStar CMS130)

Written 2026-12-29 at the end of Phase 0 on the first laptop (`SUNDAYPAULOGUCH`, Windows 11 build 26200).
Audience: the next agent continuing this work on a **laptop with a Gigabit Ethernet port** (and/or a USB 3 Gigabit adapter).

Read first: [`docs/BLUEPRINT.md`](BLUEPRINT.md) (mission, 5-phase workflow, guardrails), [`README.md`](../README.md) (how to run everything, how to load/restore backups), [`devices/aowe/f500/hardware_topology.md`](../devices/aowe/f500/hardware_topology.md) (wiring, bandwidth).

---

## 1. TL;DR — where things stand

| Area | State at handoff |
|---|---|
| Phase 0 steps 1–3 | **Done**: Bun 1.5.0, Wireshark/tshark 5.0.1, Npcap 1.90, `libusbK.dll`; repo scaffolded with deps; capture NIC scripts + bindings snapshot; topology readback; backups exported and verified |
| Phase 0 step 4 (core engine) | **Done**: `core/wpcap_ffi.ts`, `query_pcap.ts`, `capture_visuals.ts`, `capture_cold_boot.ts`, `stream_engine.ts`, `device_codec.ts`, `ether.ts`, `patterns.ts`, `mock_codec.ts`, `capture_util.ts`; `tests/core.test.ts` + `tests/topology.test.ts` (29 tests across 2 files pass); `.opencode/skills/tshark-l2/SKILL.md` |
| Backups | **Done** (not placed by the user — exported over USB by `devices/aowe/f500/backup_config.ts`): `.scr`, 36 per-card `.rcfgx`, `.oscfg`, manifest; offline loader `verify_backups.ts` passes |
| Host plumbing | `scripts/nic_led_mode.ps1`, `scripts/nic_normal_mode.ps1` (moved out of `core/`); `devices/aowe/f500/test_topology.ts` (`status`/`plan`/`apply`/`restore` temporary active-only test layouts) + `single_cabinet.md` runbook + `tests/topology.test.ts` |
| Target identity | **Resolved**: NovaStar **Nova ProHD** controller (`USB@1-4.3`), **CMS130** sender (model 25135, MAC `00:34:cb:4c:00:00:03:ca`), **AOWE F500** cards. Directory stays `devices/aowe/f500/`; `device.json` adds `"product": "Nova ProHD"` |
| Phase 1 | **Single-cabinet RE prep done**; `devices/aowe/f500/capture_control.ts` and `codec.ts` do not exist yet (need the first captures) |
| Phase 2 captures | **Single-cabinet route ready, blocked on a Gigabit capture NIC**: one cabinet on CMS130 physical port "1" = logical port 0; all test layouts + `restore` rehearsed. The cabinet loop-out did **not** link with the 100 Mbps FE `Ethernet 8` (cable good/seated, adapter PnP-OK; 2026-12-29 14:21) → loop-out appears **Gigabit-only**, so a **USB Gigabit NIC** is required on the loop-out (direct into a USB 3 port; no switch/TAP needed). **Full-wall blocked on hardware**: also needs a Gigabit NIC + Gigabit TAP or mirror/SPAN switch (~849 Mbps per row, 1.70 Gbps wall) |
| Unknowns | Stream raw vs compressed; frame/packet structure; per-card slicing; loop-out pass-through vs strip; canvas-position dependence; physical port "2" ↔ logical port 1 mapping |
| Git | repo initialised on `main`, **nothing committed yet**; `.gitignore` ignores `captures/`, `patterns/`, `node_modules/` |

**The very next actions on this machine:** attach a **USB Gigabit NIC** (RTL8153/RTL8156 class, direct into a laptop USB 3 port) to the cabinet's **loop-out** RJ45, put it in LED mode, then follow `devices/aowe/f500/single_cabinet.md` §0–§2 (Test 1 → Test 2 → Test 4; Test 3 when a second cabinet is available) and write the findings into `protocol_spec.md`. Alternatively hand off the single-cabinet tests to any laptop with a built-in Gigabit Ethernet port (it still needs the toolchain from §3, or at least Bun + Wireshark/Npcap, and USB access to the CMS130 if it also drives the layouts).

**On the new laptop (full-wall route):** set up the toolchain (§3), connect the Gigabit capture path (§3.5), validate that unicast traffic is visible on the capture NIC (§6 step 2), then run the Phase 2 capture matrix (§6) and continue with Phase 3/4.

---

## 2. What was verified on the first machine

- **Toolchain**
  - Bun 1.5.0 at `C:\Users\oguch\.bun\bin\bun.exe` (user PATH; in a new shell prepend `$env:Path = "$env:USERPROFILE\.bun\bin;$env:Path"`).
  - Wireshark 5.0.1 (`C:\Program Files\Wireshark\tshark.exe`, `dumpcap.exe`).
  - Npcap 1.90 (`C:\Windows\System32\Npcap\wpcap.dll`, `C:\Windows\System32\drivers\npcap.sys`); `bun:ffi` loads `wpcap.dll` and reports "Npcap version 1.90, based on libpcap version 1.10.7 (64-bit time_t)".
  - `C:\Windows\System32\libusbK.dll` v3.1.0.0 (unsigned upstream binary, sha256 `38605D8D5A86F408A4B7BEC60F6D4A096050EEE72F89A63A8D5BE125252D3FE7`, from GitHub `mcuee/libusbk` release `libusbK-3.1.0.0-bin.7z`). Required for `@novastar/usb` → libusb 1.x to talk to the CMS130's `libusb-win32`/`libusb0.sys` binding. A copy is also in `C:\Users\oguch\.bun\bin\libusbK.dll`.
- **USB control channel**: CMS130 enumerates as Nova ProHD (`USB\VID_0483&PID_5720`), `@novastar/usb` path `USB@1-4.3` (not a COM port; `@novastar/serial` found 0 ports). Needs NovaLCT closed.
- **Topology (read-only USB, `read_topology.ts`; all-cards JSON in `devices/aowe/f500/topology_readback_full_wall.json`, current live JSON in `topology_readback.json`)**
  - 1 sender: `CMS130`, model 25135, MAC `00:34:cb:4c:00:00:03:ca`, 2 ports, `maxPackageSize` 256, `fieldRate` 60.
  - 1 screen: UUID `6204f57d-e1e0-4d14-8e87-26c7ffa8a191`, `ScanBoardCols` 18, `ScanBoardRows` 2, origin (0,0).
  - Stored layout: 36 cabinets, each 128 wide × 256 tall → **wall 2304 × 512 px** (1,179,648 px). Note: `device.json` says "256x128"; the stored orientation is 128×256 per cabinet — same pixel count/bandwidth, but confirm physical orientation if it matters for visuals.
  - **Port 0** = row 0 = top row: 18 cabinets, single chain k0–k17, pixels x 0–2304, y 0–256. **Port 1** = row 1 = bottom row: 18 cabinets, single chain k0–k17, pixels x 0–2304, y 256–512.
  - Live liveness when the full wall was attached: **18/18 responding on each port = 36/36 online** (`topology_readback_full_wall.json`).
  - **Current physical state (2026-12-29 12:57Z readback / 14:10 local):** only **one cabinet** is connected, on the CMS130 back physical port labelled **"1"** = logical `sender0:port0` card 0 (temp 46 °C, voltage 4.4 V). Live liveness: port 0 **1/18** (first missing k1), port 1 **0/18**. Stored layout is still 18×2 / 36. Physical port "2" (logical port 1) is empty; no second cabinet is attached yet (keep one nearby only for Test 3 later).
- **Bandwidth (raw RGB888 @ 60 Hz)**: 1 cabinet 47.2 Mbps; 6 cabinets 283 Mbps; 9 cabinets 425 Mbps; **18 cabinets (one port/row) ~849 Mbps**; **36 cabinets (whole wall) 1.70 Gbps**. The CMS130 cabinet link is 1000 Mbps.
- **Backups (`devices/aowe/f500/backups/`)**
  - `aowe_f500_screen.scr` (1,182 B) — layout, 36 cabinets.
  - `rcfgx/s0p0k0.rcfgx` … `s0p1k17.rcfgx` — 36 files, 482 KB total, **all byte-unique** (per-card flash topology/point/calibration data; e.g. `FlashPTopology.FlashPubTopology.BusNum` 83 vs 87). Observed model fields are identical on all 36: Width 128, Height 256, DriverChipType 350, ScanType 16. Kept as 36 because each card's RCCB is card-specific.
  - `aowe_f500.oscfg` (485,083 B) — single-file archive: 41 ZIP entries (screen.scr, sender.cfg, 36 rcfgx, scrgxmap.map, checklist.json, …); `loadOscfg` OK, 36 receiving-card groups, 0 read failures; first OSCFG export attempt hit a transient `ReadCorrectionDataToScan` error on `s0p0k8` and was rerun clean.
  - `backup_manifest.json` — read-only session, 36/36 ok, 0 errors, file sizes.
  - `nic_bindings.json` — bindings snapshot for the old `Ethernet 8` NIC (stale on a new laptop!).
  - `bun run devices/aowe/f500/verify_backups.ts` → all files load and re-encode; exits 0.
- **Capture NIC on the old laptop**: `Ethernet 8` = Realtek USB FE (RTL8152), 100 Mbps, `\Device\NPF_{639BA941-B304-4947-9801-145B207BB7BD}`, in LED mode (only `nmap_npcap` enabled; round-trip LED→normal→LED verified), **Disconnected / 0 bps** at 14:10 local with no cable and **still Disconnected at 14:21 with the cabinet loop-out cabled** (cable confirmed good and seated, adapter PnP-OK) → the AOWE F500 loop-out is **Gigabit-only** and the FE dongle cannot link with it. The FE NIC is **not usable** for the loop-out or the wall (see §5); a **USB Gigabit NIC** (direct into a laptop USB 3 port, not the hub) is needed on the loop-out.
- **Core engine**: `bun check` clean; `bun test` 29/29 pass across 2 files (includes a real wpcap loopback send/receive test); dry-run + live-on-loopback `stream_engine.ts` runs verified; live `stream_engine.ts` → tshark loopback capture → `query_pcap.ts` verified.
- **Single-cabinet tooling (rehearsed 2026-12-29 with the one attached cabinet)**: `scripts/nic_led_mode.ps1` / `nic_normal_mode.ps1` moved to `scripts/`; `test_topology.ts` generates `test_layouts/p0_chain_n1.scr`, `p0_chain_n2.scr`, `p0_chain_n3.scr`, `p0_offset-x.scr`, `p0_offset-y.scr` offline from `backups/aowe_f500_screen.scr`. All five `apply` layouts and `restore` completed on the CMS130 (`apply/restore: complete — all N configured card-topology request(s) acknowledged (physical presence: see live probe)`); live probe showed `responding 1/N [k0]` each time; `status` afterwards still read stored layout 18×2 / 36 cabinets and live 1/18 (port 0), 0/18 (port 1). The active layout was left on `p0_chain_n1` for Test 1. Full runbook: `devices/aowe/f500/single_cabinet.md`.

---

## 3. Setting up the new laptop (from zero)

Do the steps in order. Commands are for **Windows PowerShell 5.1** (default shell). The agent's shell is **non-elevated**; anything needing admin must be started with `Start-Process ... -Verb RunAs` (the user clicks the UAC prompt) or the user runs it from an elevated PowerShell window.

### 3.1 Bun

- **Try (non-elevated user shell first):**
  ```powershell
  winget install --id Oven-sh.Bun --silent --accept-package-agreements --accept-source-agreements --disable-interactivity
  ```
- **Known blocker #1 — winget from an elevated context:** on the first machine winget returned
  `The requested operation is not permitted from an administrator context on packages installed within the user scope.` (exit `-1978335107`) for Bun when run elevated. Fix: run winget **non-elevated**, or skip winget.
- **Known blocker #2 — winget/Bun install hanging on a slow link:** the first attempt hung; don't wait on it. **Working fallback (used on the first machine):**
  1. Download the npm tarball `@oven/bun-windows-x64@1.5.0` from `https://registry.npmjs.org/@oven/bun-windows-x64/-/bun-windows-x64-1.5.0.tgz` (registry.npmjs.org was one of the few fast hosts; ~50–60 MB).
  2. Extract it (e.g. `tar -xzf bun-windows-x64-1.5.0.tgz`) and copy `package/bin/bun.exe` to `%USERPROFILE%\.bun\bin\bun.exe`.
  3. Add `%USERPROFILE%\.bun\bin` to the **user** PATH, or in each shell:
     `$env:Path = "$env:USERPROFILE\.bun\bin;$env:Path"`.
- **Verify:** `bun --version` → `1.5.0`. Note: `bun` prints errors to stderr; in PowerShell use `2>&1 | Out-String` and check `$LASTEXITCODE` — a non-zero exit makes PowerShell print a `NativeCommandError` wrapper even when the output is fine.

### 3.2 Get the repo and dependencies

Copy/clone the repo (do **not** copy `node_modules/`). Then:

```powershell
cd led-l2-protocols
bun install
bun check                                        # typecheck: "No type errors"
bun test                                         # 29 tests in 2 files; wpcap loopback test skips if Npcap is absent
bun run devices/aowe/f500/verify_backups.ts      # backup files load + re-encode (no hardware)
```

`bun.lock` pins the 5 deps: `sharp@0.35.6`, `@novastar/native@3.4.0`, `@novastar/screen@3.5.0`, `@novastar/serial@3.5.0`, `@novastar/usb@0.1.0`. `registry.npmjs.org` was the fastest host on the slow network; if installs crawl, check for a different mirror/proxy before waiting. Node is not needed.

### 3.3 Wireshark + Npcap

- Download: `https://www.wireshark.org/download/win64/` (fast host on the first machine; ~98.6 MB for the Wireshark 5.0.1 x64 installer, ~1.3 MB for the Npcap 1.90 installer). SourceForge stalled and was abandoned.
- **Wireshark silent install works:** `Start-Process <Wireshark-5.0.1-x64.exe> -ArgumentList '/S' -Wait` (exit 0, installed to `C:\Program Files\Wireshark\`).
- **Known blocker #3 — Npcap free build refuses silent install:** `npcap-1.90.exe /S` exits with code `2` and installs nothing (`wpcap.dll` absent). The user must run the Npcap installer **interactively** (double-click, click through the wizard; defaults are fine). Do not deselect the WinPcap-API-compatible pieces; the DLL ends up at `C:\Windows\System32\Npcap\wpcap.dll`.
- **Verify:**
  ```powershell
  Test-Path 'C:\Program Files\Wireshark\tshark.exe','C:\Windows\System32\Npcap\wpcap.dll'
  bun run core/wpcap_ffi.ts          # prints Npcap version + device list via bun:ffi
  ```
  If the version prints but the device list is missing or errors on this machine, remember `\Device\NPF_Loopback` is always present (good for a self-test).
- Npcap capture in `tshark` needs an elevated shell or the Npcap "restrict to administrators" setting off; if `tshark` says it cannot open the adapter, run the capture from an elevated shell.

### 3.4 USB control channel (CMS130) — only needed for topology/backup/control captures

Only required if you will probe the CMS130 over USB (`read_topology.ts`, `backup_config.ts`, Phase 1 `capture_control.ts`). Capturing Ethernet traffic does not need this.

1. **Known blocker #4 — NovaLCT holds the USB interface.** While NovaLCT (or its helpers `MarsServerProvider`, `NovaMonitorManager`, `LCT_XCenter`, `marsproxy`) is running, `usb.open()` fails with `LIBUSB_ERROR_ACCESS`. Close NovaLCT and kill the helpers first (`Get-Process` the names above; `Stop-Process -Force`). NovaLCT was left closed on the first machine.
2. **Known blocker #5 — `libusbK.dll` missing.** The CMS130 is bound to the `libusb-win32` driver (`libusb0.sys`, driver 1.2.6.0); libusb 1.x (used by `@novastar/usb`) needs the `libusbK.dll` bridge. Symptom: `usb.open`/libusb error about missing libusbK / `LIBUSB_ERROR_NOT_SUPPORTED`. Fix: copy `libusbK.dll` (x64, v3.1.0.0, sha256 `38605D8D5A86F408A4B7BEC60F6D4A096050EEE72F89A63A8D5BE125252D3FE7`, GitHub `mcuee/libusbk` release `libusbK-3.1.0.0-bin.7z`) into `C:\Windows\System32\` (needs admin; it is an **unsigned** upstream binary) and restart the shell. If the CMS130 is bound to a different driver on the new laptop (`libusbK`/WinUSB already, or nothing), check Device Manager / `findUsbDevices()` first — only install the bridge if needed.
3. **Verify (read-only, no hardware change):** `bun run devices/aowe/f500/read_topology.ts` (opens `{ readOnly: true }`; rewrites `topology_readback.json` from the live controller and prints the 36-cabinet layout + per-port responding counts). Expect `USB@…` from `findUsbDevices()`, `CMS130`, 18×2, 36 cabinets in the stored layout, and live counts matching what is physically attached — **1/18 (port 0) + 0/18 (port 1)** with the current single cabinet, or **18/18 + 18/18** if the full wall is reattached. `bun run devices/aowe/f500/test_topology.ts status` gives the same stored/live summary faster to read. Do not run `backup_config.ts` unless you intend to refresh the backups (it overwrites the files in `backups/`).

### 3.5 Hardware setup for capturing the wall

1. **Gigabit NIC.** Use the laptop's built-in Gigabit Ethernet port if present, or a **USB 3 Gigabit adapter** (RTL8153 / RTL8156 class; market leads from the first machine: TP-Link UE300 RTL8153, UE306 AX88179 ≈ ₦30–39k). Connect it **directly to a laptop USB 3 port** — see blocker #6. Do not touch `Wi-Fi`.
2. **Make the processor→cabinet link visible** (mandatory, see BLUEPRINT): a passive **Gigabit Ethernet TAP** inline between the CMS130 port and that port's first cabinet (preferred), or a **managed Gigabit switch with port mirroring/SPAN** (market leads: TP-Link TL-SG105E ≈ ₦26–51k, TL-SG108E) mirroring the CMS130 port to the capture NIC's port. No local Gigabit TAP was found on the first machine; a 10/100 TAP is not usable (the link is 1 Gbps and ~849 Mbps per port). On a mirror switch, make sure the mirror session includes **both directions** (ingress + egress) of the source port and that the destination port is the capture NIC only.
3. **One row at a time.** Each CMS130 port is a single chain of 18 cabinets ≈ 849 Mbps at raw RGB888 60 Hz; the whole wall is 1.70 Gbps across two ports. One Gigabit capture NIC can capture **port 0 (top row) or port 1 (bottom row)** at a time. Capturing both rows simultaneously needs two Gigabit capture NICs (mirroring both into one port would oversubscribe it). Decide which row each capture targets and record it.
4. **Identify the capture NIC and its Npcap name:**
   ```powershell
   Get-NetAdapter | Format-Table Name, InterfaceDescription, Status, LinkSpeed
   bun run core/stream_engine.ts --list-devices     # or: bun run core/wpcap_ffi.ts
   ```
   Record the adapter name, GUID, Npcap `\Device\NPF_{GUID}`, driver and link speed in `devices/aowe/f500/hardware_topology.md` (replace the old `Ethernet 8` capture-NIC section or add the new one).
5. **Put the capture NIC in LED mode and snapshot its bindings.** `scripts/nic_led_mode.ps1` and `scripts/nic_normal_mode.ps1` default to `-AdapterName 'Ethernet 8'` and snapshot into `devices/aowe/f500/backups/nic_bindings.json`. On the new laptop run (elevated):
   ```powershell
   .\scripts\nic_led_mode.ps1 -AdapterName '<new adapter name>'
   ```
   This overwrites `nic_bindings.json` with the new adapter's bindings — intended, but be aware the old snapshot is replaced. The scripts refuse adapter names matching Wi-Fi/Wireless/WLAN/Bluetooth. `stream_engine.ts` passes `--adapter <name>` to them.
6. **Record the inline TAP/switch point** (which CMS130 port, which cabinet, TAP/switch model, mirror ports) in `hardware_topology.md` before capturing.

### 3.6 Single-cabinet capture path (no TAP/mirror switch — current one-cabinet setup)

Use this when only one cabinet is attached. The laptop NIC listens on the cabinet's **loop-out** (second RJ45) and sends nothing; no switch/TAP is required when the NIC connects **directly** to the loop-out. Full runbook with expected outputs and troubleshooting: **`devices/aowe/f500/single_cabinet.md`**.

1. **Wiring:** CMS130 back physical port labelled **"1"** (= logical `sender0:port0`) → cabinet input (already connected); cabinet **loop-out** → **USB Gigabit NIC** on the laptop (RTL8153/RTL8156 class, direct into a laptop USB 3 port — **not** the USB hub). Keep port "2" / logical port 1 empty and do not daisy-chain a second cabinet until Tests 1, 2 and 4 are captured.
2. **Link check:** the 100 Mbps FE `Ethernet 8` (RTL8152) was tested on the loop-out on 2026-12-29 14:21 and stayed `Disconnected` / `0 bps` (cable good and seated) → the loop-out appears **Gigabit-only**; do not spend time retrying the FE dongle. With the USB Gigabit NIC attached, `Get-NetAdapter | Format-Table Name, InterfaceDescription, Status, LinkSpeed` should show the new adapter **Up / 1 Gbps**. Put it in LED mode with `.\scripts\nic_led_mode.ps1 -AdapterName '<new name>'` (elevated; overwrites `backups/nic_bindings.json`), find its Npcap device with `bun run core/wpcap_ffi.ts`, record it in `hardware_topology.md`, and use it instead of `Ethernet 8` / `\Device\NPF_{639BA941-...}`. A plain non-mirroring Gigabit switch between loop-out and laptop will **not** work (it filters the unicast video frames).
3. **Read-only status:** `bun run devices/aowe/f500/test_topology.ts status` (~20 s) → stored 18×2 / 36 cabinets; live `sender0:port0: responding=1/18 (first missing k1)`, `sender0:port1: responding=0/18`.
4. **Apply a temporary active layout and capture** (details and all four tests in `single_cabinet.md`):
   ```powershell
   bun run devices/aowe/f500/test_topology.ts apply --layout chain --n 1
   bun run core/capture_visuals.ts --pattern red --cols 1 --rows 1 --allow-primary `
     --iface '\Device\NPF_{639BA941-B304-4947-9801-145B207BB7BD}' `
     --out captures/aowe/f500/single/t1_chain_n1_red.pcapng --duration 5 --max-packets 400000
   bun run core/query_pcap.ts captures/aowe/f500/single/t1_chain_n1_red.pcapng --packets 8 --gaps --max-lines 30
   ```
   Test 1 = 1-card chain (does loop-out pass the full stream?); Test 2 = 2-/3-card virtual chains with only k0 physical (residual slices at loop-out); Test 4 = `offset-x` / `offset-y` (is the slice addressed by chain index or canvas position?); Test 3 = real 2-cabinet daisy-chain (later, needs a second cabinet).
5. **Restore:** `bun run devices/aowe/f500/test_topology.ts restore` re-applies the full-wall topology from `backups/aowe_f500.oscfg` to the active registers (never persisted; a CMS130 power cycle also reverts). Stored layout still reads 18×2 / 36.

---

## 4. Blockers experienced on the first machine and their solutions

| # | Blocker / symptom | Root cause | Solution / workaround |
|---|---|---|---|
| 1 | `winget install Oven-sh.Bun` → "requested operation is not permitted from an administrator context on packages installed within the user scope" (exit `-1978335107`) | winget user-scope package refused under an elevated context | Run winget non-elevated, or skip it: download npm tarball `@oven/bun-windows-x64@1.5.0` and copy `package/bin/bun.exe` to `%USERPROFILE%\.bun\bin\bun.exe` |
| 2 | winget installs hanging / very slow | slow network / mirrors | Abandoned winget; `wireshark.org/download/win64/` (~98 MB) and `registry.npmjs.org` were fast; GitHub `mcuee/libusbk` (~6.5 MB) fine; SourceForge stalled. Don't retry stalled hosts blindly |
| 3 | `npcap-1.90.exe /S` exits `2`, installs nothing; `dumpcap -D` says "Unable to load Npcap (wpcap.dll)" | Npcap free-build installer refuses silent mode | Run the Npcap installer interactively (user clicks through once); verify `C:\Windows\System32\Npcap\wpcap.dll`; Wireshark `/S` is fine |
| 4 | `usb.open()` → `LIBUSB_ERROR_ACCESS` | NovaLCT / `MarsServerProvider` / `NovaMonitorManager` / `LCT_XCenter` / `marsproxy` hold the USB interface | Close NovaLCT and kill the helpers; reopen |
| 5 | libusb can't open the CMS130 although the device is present | CMS130 bound to `libusb-win32` (`libusb0.sys`); libusb 1.x wants `libusbK` | Installed `libusbK.dll` v3.1.0.0 x64 into `C:\Windows\System32` (unsigned), restarted shell |
| 6 | USB Gigabit NIC would be capped (~300 Mbps) | CMS130 and the FE NIC both hung off a `Generic USB Hub` (USB 2.0, VID_214B&PID_7250) | Plug the Gigabit NIC **directly into a laptop USB 3 port**, not the hub |
| 7 | Capture NIC only 100 Mbps (Realtek RTL8152, "Realtek USB FE Family Controller") | old adapter is Fast Ethernet; wall needs ~849 Mbps per row | Replace with Gigabit NIC + Gigabit TAP or mirror switch; keep the FE NIC only for control-plane/fallback |
| 8 | No passive Gigabit TAP available locally | marketplace only had USB NICs / switches | Buy a mirror-capable GB switch (TL-SG105E/SG108E class) or order a Gigabit TAP |
| 9 | `bun` not found in a new shell | Bun installed to `%USERPROFILE%\.bun\bin`, not in the current session PATH | `$env:Path = "$env:USERPROFILE\.bun\bin;$env:Path"` (or add to user PATH permanently) |
| 10 | Elevation-required steps (`nic_*.ps1`, interactive Npcap install, copying to `System32`) fail from the agent shell | agent shell is non-elevated (`SUNDAYPAULOGUCH\oguch`) | `Start-Process powershell -Verb RunAs -ArgumentList ...` and have the user click UAC; the scripts carry `#requires -RunAsAdministrator` |
| 11 | Transient `ReadCorrectionDataToScan` failure on one card during the first OSCFG export (`s0p0k8`) | transient USB/card read glitch | Rerun `backup_config.ts`; clean rerun had 0 readErrors. Check `backup_manifest.json` (`error` per target, `oscfg.readErrors`) and `verify_backups.ts` |
| 12 | On `\Device\NPF_Loopback`: `pcap_sendpacket`/sendqueue fail with "The parameter is incorrect (87)", or rc = frame length + 16 | Npcap loopback rejects **unicast** destinations | Use broadcast/multicast destinations on loopback (the built-in mock codec does this). On loopback tshark records linktype 0 (NULL/loopback) even though Ethernet frames loop back unchanged |
| 13 | `pcap_findalldevs` crash / access violation when freeing | freed with pointer-to-pointer holder instead of the list head | Fixed in `core/wpcap_ffi.ts`: `pcap_freealldevs(head)`; don't regress |
| 14 | `bun check` type errors in device scripts, `candidates.find(... existsSync(p))` | TS strict narrowing on `string \| undefined \| null` | Fixed with typed guard `typeof p === 'string' && ...`; keep `bun check` clean |
| 15 | No mirror-capable Gigabit switch, no Gigabit TAP, no Gigabit NIC; only `Ethernet 8` (100 Mbps FE) and one cabinet attached | full wall is ~1.70 Gbps (18-card row ~849 Mbps) — far above FE; single-cabinet testing is authorized | Single-cabinet RE on the cabinet **loop-out** (NIC listens only, sends nothing) with temporary active-only test layouts from `test_topology.ts`. **Tested 2026-12-29 14:21: the FE `Ethernet 8` stays `Disconnected` / `0 bps` on the loop-out even with a good, seated cable (adapter PnP-OK) → the F500 loop-out is Gigabit-only.** So a **USB Gigabit NIC** (direct into a laptop USB 3 port, not the hub) is required on the loop-out; no mirror switch/TAP is needed for single-cabinet capture, but a plain non-mirroring switch would filter the unicast video. Full-wall captures still need a Gigabit NIC + Gigabit TAP/mirror switch. See `single_cabinet.md` |
| 16 | Stored layout addresses 36 cards but only card 0 answers (35 timeouts; `status` takes ~20 s) | the CMS130 stored/software layout is the full 18×2 wall; only one cabinet is wired on logical port 0 | Never persist test layouts: `applyTopology` / `restoreOscfg(..., { topology: true })` write active registers only; a CMS130 power cycle reverts to the stored layout; `read_topology.ts` / `status` still show 36 stored cabinets |
| 17 | `applyTopology` of 2-/3-card layouts prints `complete` even though k1..kN-1 are absent | the CMS130 acknowledges card-addressed topology writes; only read probes time out | Don't trust "complete": read the `live sender0:port0: responding 1/N [k0]` line printed after `apply` (or run `status`). `test_topology.ts` has a defensive fallback that catches card-addressed `ResponseError`/`TimeoutError`, recalculates the cards before the missing index, and rethrows anything else |
| 18 | `capture_visuals.ts` refuses: "No secondary display detected" (`--list-displays` shows only `\\.\DISPLAY1 1536x864 primary`) | HDMI display not connected/detected | Pass `--allow-primary` (already in the `single_cabinet.md` commands; a real secondary display is still preferred when present) or connect the HDMI display. For single-cabinet captures use **solid colours** — the pattern is stretched full-screen and the sender crops only its layout rectangle |
| 19 | Docs corrupted when rewritten with PowerShell 5.1 `Get-Content`/`Set-Content` (UTF-8 read as ANSI, punctuation lost) | Windows PowerShell 5.1 default encodings | Edit docs with the editor or Bun `fs` (UTF-8), not PowerShell text cmdlets; if PowerShell is unavoidable, handle bytes explicitly and verify with `readFileSync(...).toString('utf8')` (no U+FFFD) |

Things that worked first time, for reference: `bun:ffi` `dlopen` of `wpcap.dll` and `pcap_open`/`pcap_next_ex`/`pcap_sendqueue_*`; `sharp` PNG/JPEG; `@novastar/screen` offline `load*`/`save*`; `readTopology()` / `diagnoseScreen()` / `readReceivingCardConfig()` / `exportOscfg()` over read-only USB; Wireshark silent `/S`; `tshark -i '\Device\NPF_Loopback' -c N -a duration:S -w file -F pcapng`.

---

## 5. Key facts to carry over

### Wall / topology

- Target path: `devices/aowe/f500/`; wall model AOWE F500 receiving cards, 8-bit, 60 Hz. Identity resolved: vendor **NovaStar**, product **Nova ProHD** (USB controller), sender **CMS130**, receiving card **AOWE F500** (`device.json` has `"product": "Nova ProHD"`).
- Processor: CMS130, 2 Ethernet ports, `maxPackageSize` 256 (bytes per packet), field rate 60 Hz; MAC `00:34:cb:4c:00:00:03:ca`.
- Layout: 18 × 2 cabinets of **128 × 256 px** (stored orientation) → **2304 × 512 px**. Port 0 = top row, port 1 = bottom row; each is a single chain of 18 cards (k0–k17). Physical port labelled "1" on the CMS130 back = logical port 0.
- Current physical state: **1 cabinet** on logical port 0 card 0 (live 1/18 on port 0, 0/18 on port 1); stored layout still 36 cards; `Ethernet 8` in LED mode, **Disconnected / 0 bps** with the cabinet loop-out cabled (cable confirmed good/seated, 2026-12-29 14:21) → the loop-out appears Gigabit-only, so a **USB Gigabit NIC** is needed on the loop-out. Single-cabinet tests 1/2/4 use `test_topology.ts` + `single_cabinet.md` (loop-out capture ~47 Mbps raw, no switch/TAP); Test 3 needs a second cabinet.
- Bandwidth table: 1 cabinet 47.2 Mbps · 2 cabinets 94.4 · 6 cabinets 283 · 9 cabinets 425 · **18 cabinets 849 Mbps (one port/row)** · **36 cabinets 1.70 Gbps**. CMS130 cabinet link is 1000 Mbps.
- `stream_engine.ts` / `capture_visuals.ts` / `patterns.ts` default to 18×2 cabinets of 128×256 → 2304×512, matching the stored layout from the CMS130. `--cols --rows --cabinet-w --cabinet-h` override the geometry if the readback proves wrong.

### Backups

- 36 `.rcfgx` are genuinely different per card (36/36 distinct SHA-256) — do not collapse them; `aowe_f500.oscfg` is the single-file archive.
- Manifest: 36/36 rcfgx ok, oscfg readErrors 0, readOnly true, `finishedAt` present (2026-12-29T12:03:11Z).
- Loading/restoring is documented in `README.md` §Backups. Writes are only allowed with a non-`readOnly` session; `preflightOscfgRestore` first; `persist` only when you mean to write SPI flash.

### Capture naming / matrix (Phase 2)

Output files go to `captures/aowe/f500/`:
`01_black`, `02_red`, `03_green`, `04_blue`, `05_gray50`, `06_top_left`, `07_bottom_right`, `08_cabinet_grid`, `09_brightness_step`, `10_cold_boot`, `11_topology_push`, `12_config_push`, `13_blackout_freeze`, `14_color_temp_gamma`, `15_cabinet_telemetry` (all `.pcapng`). Pattern names in `core/patterns.ts`: `black, red, green, blue, gray50, white, top-left, bottom-right, cabinet-grid` (+ `brightness-step`, `image:<file>`, `color:#RRGGBB`). Tooling: `core/capture_visuals.ts` (patterns 01–09, 13–14, `--image`, `--frames-dir`), `core/capture_cold_boot.ts` (10), Phase 1 `capture_control.ts` using `@novastar/*` over USB for 11–15 (topology push, RCFGX push, blackout/freeze, color temp/gamma, telemetry poll).

Guardrails (repeat): never print raw hex / `tshark -V` / `-T json` to stdout; every live tshark has `-c` (and the helpers add `-a duration:`); inspect with `core/query_pcap.ts` (≤30 lines); write verified findings into `devices/aowe/f500/protocol_spec.md`; run `/new` between phases; don't touch Wi-Fi.

---

## 6. Continuation roadmap

> **Current single-cabinet route (needs a Gigabit NIC, no mirror switch/TAP):** follow §3.6 and `devices/aowe/f500/single_cabinet.md` — attach a **USB Gigabit NIC** to the cabinet loop-out (the 100 Mbps FE `Ethernet 8` did not link; loop-out is Gigabit-only), then Test 1 (`apply --layout chain --n 1`, capture at loop-out), Test 2 (`chain --n 2`, `chain --n 3`), Test 4 (`offset-x`, `offset-y`), then `restore`. Test 3 (real 2-cabinet daisy-chain) only when a second cabinet is available. The full-wall roadmap below applies on a Gigabit-equipped laptop with a TAP/mirror switch.

### Step 0 — environment & sanity checks

```powershell
$env:Path = "$env:USERPROFILE\.bun\bin;$env:Path"
bun --version                                    # 1.5.0
bun install
bun check                                        # clean
bun test                                         # 29 pass across 2 files (loopback test needs Npcap)
bun run core/wpcap_ffi.ts                        # Npcap version + devices incl. new Gigabit NIC + Loopback
bun run devices/aowe/f500/verify_backups.ts      # backups load and re-encode
```

### Step 1 — finish Phase 1 prep

1. **Target identity — RESOLVED (2026-12-29).** NovaStar **Nova ProHD** (USB controller) / **CMS130** sender / **AOWE F500** receiving cards. Keep the existing `devices/aowe/f500/` path (no rename); `device.json` now has `"product": "Nova ProHD"` alongside `"vendor": "NovaStar"`, `"processor": "CMS130"`, `"receiving_card": "AOWE F500 (256x128)"`.
2. **Update hardware docs** for the new capture NIC + TAP/mirror switch + inline point in `devices/aowe/f500/hardware_topology.md` (and `nic_bindings.json` via `nic_led_mode.ps1 -AdapterName '<new>'`).
3. **Write `devices/aowe/f500/capture_control.ts`** (Phase 1 step 2): USB control captures over `@novastar/usb` + `@novastar/screen` (open with `readOnly: true` first; non-readOnly only for the deliberate control writes 11–14), driving the same bounded tshark capture (always `-c` and `-a duration:`) on the Ethernet capture NIC while issuing: topology push/save, RCFGX push/save (use one of the 36 backups or a scratch test), blackout/freeze toggles, RGB gain/color temperature/gamma writes, telemetry poll. Keep these functions separate and opt-in — a write to the wall must never happen while a video capture is running.
4. **Validate syntax and pause:** `bun build --no-bundle core/*.ts devices/aowe/f500/*.ts --outdir "$env:TEMP\led_build"`; then confirm with the user the physical cabling (TAP/mirror inline point, which CMS130 port feeds which row, mirror config) and that backups are in place before Phase 2.

### Step 2 — capture-topology validation (before any Phase 2 capture)

- With the TAP/mirror in place and capture NIC in LED mode (or at least promiscuous and not bound to TCP/IP), run a short bounded capture while the wall is live:
  ```powershell
  & 'C:\Program Files\Wireshark\tshark.exe' -n -i '\Device\NPF_{NEW_GUID}' -c 5000 -a duration:3 -w captures/aowe/f500/00_link_check.pcapng -F pcapng
  bun run core/query_pcap.ts captures/aowe/f500/00_link_check.pcapng --packets 5
  ```
- You must see **unicast frames in both directions** (processor→cabinet video and cabinet→processor replies), not just broadcast/multicast. If not, fix the TAP/mirror before continuing (a plain switched port or promiscuous mode alone will not show them). Expect roughly 850 Mbps of traffic on one row; if you see far less, the mirror may only include one direction or the wrong port.

### Step 3 — Phase 2: 15-capture matrix

For each capture: set the visual pattern (HDMI secondary display via `capture_visuals.ts`, or the NovaLCT/USB control script for the non-visual ones), start a bounded tshark capture, let it run a fixed window (e.g. 3 s ≈ 180 refresh cycles at 60 Hz; `brightness-step` long enough for 100→50→100 % steps, e.g. 2 × `--step-ms`), then inspect with `query_pcap.ts` (≤30 lines). One row at a time unless you have two Gigabit NICs. Suggested starts:

```powershell
# 01–09 / 13–14 visual patterns (one row mirrored at a time)
bun run core/capture_visuals.ts --pattern red  --iface '\Device\NPF_{NEW_GUID}' --out captures/aowe/f500/02_red.pcapng  --duration 3 --max-packets 400000
bun run core/capture_visuals.ts --pattern brightness-step --steps 255,128,255 --step-ms 1500 --iface '\Device\NPF_{NEW_GUID}' --out captures/aowe/f500/09_brightness_step.pcapng --duration 6
# 10 cold boot
bun run core/capture_cold_boot.ts --iface '\Device\NPF_{NEW_GUID}' --out captures/aowe/f500/10_cold_boot.pcapng --duration 20 --max-packets 100000
# after each:
bun run core/query_pcap.ts captures/aowe/f500/02_red.pcapng --gaps --packets 5
```

If the wall is 1.70 Gbps and the mirror only carries one row, record in each capture's notes which port/row was mirrored. Watch for drops (`nic stats: drop=…` in `stream_engine`, and pcap stats) — if the capture path drops packets, the stream is likely compressed or the NIC is not really Gigabit / is behind the USB hub.

### Step 4 — Phase 3: differential extraction

- Compare `01_black` → `02_red` → `03_green` → `04_blue` → `05_gray50`: frame length deltas, EtherType(s), SYNC/period (60 Hz), channel order (`RGB`/`BGR`/`GRB`), bytes per pixel, header fields.
- `06_top_left` / `07_bottom_right` give cabinet/pixel offsets; `08_cabinet_grid` gives per-cabinet ID mapping (snake vs straight chain) for each port.
- `09_brightness_step` / `14_color_temp_gamma`: whether brightness is in-band or control-frame only; LUT/gamma behaviour.
- `10_cold_boot`: startup handshake / LUT burst; `11`–`15`: control-plane framing (topology push, RCFGX push, blackout/freeze, gain/gamma, telemetry poll/reply). Pull printable payload tags (`query_pcap.ts` prints them) to find command prefixes like `USBC`; do not dump hex to the chat.
- Write verified findings into `devices/aowe/f500/protocol_spec.md`, update `device.json`, and write `devices/aowe/f500/dissector.lua`. Prompt the user to run `/new` before Phase 4.

### Step 5 — Phase 4: codec + verification

1. Implement `devices/aowe/f500/codec.ts` exporting an `L2DeviceCodec` (`id`, `description`, `init`, `encodeFrame(rgb, ctx)`, `provision(ctx)`, `buildTelemetryPoll(ctx)`, `parseTelemetry(frame, ctx)`, `close`). Reference `core/device_codec.ts` and `core/mock_codec.ts`; the engine calls `encodeFrame` for one refresh tick of the full 2304×512 wall (`rows[0]` top row → port 0 chain, `rows[1]` bottom row → port 1 chain). If the real protocol carries both rows in separate port streams, the codec can use `ctx.transport` directly or return frames tagged for the port — design this from the captured protocol, and keep the `L2DeviceCodec` contract (or extend it deliberately and update the engine).
2. Disconnect the proprietary processor and plug the capture NIC directly into **Cabinet #1** of the target port (no TAP/mirror; the laptop NIC is now the sender). Run the engine from an elevated shell so NIC-mode scripts can run, e.g.:
   ```powershell
   bun run core/stream_engine.ts --codec aowe/f500 --solid '#ff0000' --fps 60 --frames 120 --iface '\Device\NPF_{NEW_GUID}' --adapter '<new adapter>'
   bun run core/stream_engine.ts --codec aowe/f500 --sweep --fps 60 --iface '\Device\NPF_{NEW_GUID}' --adapter '<new adapter>'
   bun run core/stream_engine.ts --codec aowe/f500 --image .\frame.jpg --fps 60 --iface ... --adapter ...
   bun run core/stream_engine.ts --codec aowe/f500 --provision --iface ... --adapter ...
   bun run core/stream_engine.ts --codec aowe/f500 --monitor --polls 5 --iface ... --adapter ...
   ```
   Ctrl+C stops streaming; the engine then closes the handle and runs `nic_normal_mode.ps1`. Verify solid colors, sweep, 60 Hz image/video streaming across `--cols/--rows`, blank-card provisioning, and telemetry polling.
3. Keep the 36-card backup set intact; any test write to the wall should be recoverable via `aowe_f500.oscfg` (preflight → restore → verify).

---

## 7. Open questions / decisions before proceeding

1. **Target identity (ask the user):** `device.json` says vendor `NovaStar`, processor `CMS130`; directory is `devices/aowe/f500/` and backup names are `aowe_f500*`; the USB controller reports `Nova ProHD`; sender reports `CMS130`; receiving card is AOWE F500. Confirm the canonical vendor/model for `protocol_spec.md` / `codec.ts` and whether `device.json`'s vendor field should be changed.
2. **Cabinet orientation:** stored layout has cabinets 128 px wide × 256 px tall in an 18 × 2 grid → 2304 × 512. `device.json` says `"AOWE F500 (256x128)"`. Pixel count and bandwidth are identical; confirm physical orientation before trusting visual coordinates.
3. **Raw vs compressed stream:** unknown until the first real capture; bandwidth math (849 Mbps/row, 1.70 Gbps wall) assumes raw RGB888 @ 60 Hz. If captured traffic is much lower, the protocol is likely compressed/encoded.
4. **Physical cable ↔ logical port mapping:** the CMS130 back physical port labelled **"1"** maps to **logical `sender0:port0` card 0** (top row) — confirmed 2026-12-29 by the single-cabinet live probe. Physical port "2" ↔ logical port 1 (bottom row) is expected but unconfirmed until the full wall is recabled.
5. **Capture NIC count / strategy:** one Gigabit NIC = one row at a time; capturing both rows simultaneously needs two Gigabit NICs or two runs. Decide which row each capture file represents and document it per capture.
6. **NIC-mode script adapter defaults:** both `scripts/nic_led_mode.ps1` and `scripts/nic_normal_mode.ps1` default to `-AdapterName 'Ethernet 8'`; pass the new adapter name or update the defaults. `nic_bindings.json` is machine-specific.
7. **Phase 1 `capture_control.ts` scope:** which of captures 11–15 can be driven purely via `@novastar/screen` APIs (topology push via `applyTopology`/`persistTopology`, RCFGX push via `applyReceivingCardConfig`/`persistReceivingCardConfig`, telemetry via `ReadHWStatus`/`diagnoseScreen`, brightness/gamma via `WriteBrightness`/`WriteGamma`) vs what needs NovaLCT UI steps; keep all wall writes explicit and preceded by backup verification.

---

## 8. Cheat sheet

```powershell
# shell setup
$env:Path = "$env:USERPROFILE\.bun\bin;$env:Path"

# checks
bun check
bun test
bun run devices/aowe/f500/verify_backups.ts

# Npcap devices / wpcap self-check
bun run core/wpcap_ffi.ts
bun run core/stream_engine.ts --list-devices

# backups / topology (USB, read-only; NovaLCT must be closed)
bun run devices/aowe/f500/read_topology.ts
bun run devices/aowe/f500/backup_config.ts [--only 0,0,0 | --no-oscfg | --no-rcfgx]

# single-cabinet test layouts (active registers only; see devices/aowe/f500/single_cabinet.md)
bun run devices/aowe/f500/test_topology.ts status
bun run devices/aowe/f500/test_topology.ts plan --layout chain --n 1
bun run devices/aowe/f500/test_topology.ts apply --layout chain --n 1   # also: --n 2, --n 3, --layout offset-x | offset-y
bun run devices/aowe/f500/test_topology.ts restore                      # back to the 36-card wall topology
bun run core/capture_visuals.ts --pattern red --cols 1 --rows 1 --allow-primary --iface '\Device\NPF_{639BA941-B304-4947-9801-145B207BB7BD}' --out captures/aowe/f500/single/t1_chain_n1_red.pcapng --duration 5 --max-packets 400000

# dry-run engine (no hardware)
bun run core/stream_engine.ts --codec mock --solid '#ff0000' --dry-run --frames 3
bun run core/stream_engine.ts --codec mock --sweep --dry-run
bun run core/stream_engine.ts --codec mock --pattern cabinet-grid --dry-run --preview patterns/preview.png

# captures (always bounded: -c + -a duration:)
bun run core/capture_visuals.ts --list-displays
bun run core/capture_visuals.ts --pattern red --iface '\Device\NPF_{GUID}' --out captures/aowe/f500/02_red.pcapng --duration 3 --max-packets 400000
bun run core/capture_cold_boot.ts --iface '\Device\NPF_{GUID}' --out captures/aowe/f500/10_cold_boot.pcapng --duration 20 --max-packets 100000

# inspect (<= 30 lines, no payload bytes)
bun run core/query_pcap.ts captures/aowe/f500/02_red.pcapng --gaps --packets 5

# NIC mode (elevated)
.\scripts\nic_led_mode.ps1 -AdapterName '<adapter>'
.\scripts\nic_normal_mode.ps1 -AdapterName '<adapter>'

# validation gate / skills
bun build --no-bundle core/*.ts devices/aowe/f500/*.ts --outdir "$env:TEMP\led_build"
# skill: .opencode/skills/tshark-l2/SKILL.md
```

First-machine logs of the install attempts (may not exist on the new laptop): `C:\Users\oguch\AppData\Local\Temp\opencode\phase0_install.log`, `phase0_wireshark_install.log`, `phase0_nic.log`.
