# Open LED Layer 2 Protocol Reverse-Engineering & Driver Blueprint

## 1. Mission & Repository Architecture
- **Goal:** Build an open, vendor-agnostic catalog (`devices/<vendor>/<model>/`) of raw Layer 2 Ethernet LED display protocols capable of provisioning receiving cards, streaming 60Hz media, and polling telemetry directly from a laptop NIC (`bun:ffi` -> `wpcap.dll`) without proprietary sending processors.
- **Runtime:** 100% Native Windows + **Bun** (TypeScript, zero Python).
- **Strict Context-Window Guardrails (200k Token Limit):**
  1. NEVER print raw packet hex, `tshark -V`, or `-T json` to stdout. Capture to `captures/<vendor>/<model>/*.pcapng` and inspect via `core/query_pcap.ts` (`<= 30 lines` stdout).
  2. Enforce `-c` packet limits on every live `tshark` capture.
  3. Write verified findings immediately into `devices/<vendor>/<model>/protocol_spec.md` and run `/new` between phases.

---

## 2. Generic 5-Phase Execution Workflow

### Phase 0: Autonomous System Bootstrap, Scaffolding & NIC Setup (Agent Runs)
1. **Install Runtime & Packet Tools:** Run via PowerShell:
   - `winget install --id Oven-sh.Bun --silent --accept-package-agreements --accept-source-agreements`
   - `winget install --id WiresharkFoundation.Wireshark --silent --accept-package-agreements --accept-source-agreements`
   - Refresh PATH, verify `"C:\Program Files\Wireshark\tshark.exe"` and `C:\Windows\System32\Npcap\wpcap.dll` exist (if `wpcap.dll` is missing, prompt user to click through the Npcap GUI prompt once).
2. **Scaffold Catalog Repository:**
   - Create `core/`, `devices/_template/backups/`, `devices/<vendor>/<model>/backups/`, `captures/`, `patterns/`, `.opencode/skills/tshark-l2/`, and `.gitignore` (ignoring `captures/`, `patterns/`, `node_modules/`).
   - Run `bun init -y` and `bun add sharp @novastar/native @novastar/screen @novastar/serial @novastar/usb`.
3. **Discover & Isolate Capture NIC:**
   - Run `Get-NetAdapter` and `tshark.exe -D` to locate the physical/USB Gigabit Ethernet adapter (do NOT touch `Wi-Fi`), record its adapter name, Npcap GUID/index, and any attached controller port:
     - Serial/COM controllers: use the current `@novastar/serial` API — `listSerialPorts()` (enumerate OS ports without opening), `findSendingCards()` (filter by known USB VID/PID without opening), `discoverSerialDevices()` (active 115200-baud probe; pass a `filter` to skip unrelated ports).
     - Controllers NovaLCT reports as `USB@...`: use `@novastar/usb` (`findUsbDevices()`, `usb.open(path, { readOnly: true })`) — these are NOT COM ports.
     - Do not use the removed legacy `findAll()` API.
   - Generate `scripts/nic_led_mode.ps1` (`Disable-NetAdapterBinding`) and `scripts/nic_normal_mode.ps1` (`Enable-NetAdapterBinding`).
   - Run `scripts/nic_led_mode.ps1` and save hardware bindings in `devices/<vendor>/<model>/hardware_topology.md`.
4. **Build Core Engine:** Write `core/wpcap_ffi.ts` (`bun:ffi` `wpcap.dll` sendqueue + `.pcapng` EPB reader), `core/query_pcap.ts`, `core/capture_visuals.ts`, `core/capture_cold_boot.ts`, and `core/stream_engine.ts`.

### Phase 1: Target-Specific Capture Script Prep (Agent Runs)
1. Configure `core/capture_visuals.ts` (`sharp` + `msedge.exe` full-screen on secondary HDMI) for the target wall's `(cols x rows)` and `(cabinet_w x cabinet_h)` resolution.
2. Implement `devices/<vendor>/<model>/capture_control.ts` using vendor SDKs/serial hooks (`@novastar/*` for NovaStar) to automate USB control captures.
3. Prepare the capture topology (see Phase 2 prerequisite): confirm whether a passive Ethernet TAP or a mirrored/SPAN switch port is available and document the inline point in `devices/<vendor>/<model>/hardware_topology.md`.
4. Validate syntax (`bun build --no-bundle core/*.ts devices/<vendor>/<model>/*.ts`), then pause and ask the user to confirm physical cabling + supply the backup config for the target (`aowe/f500`) in `devices/aowe/f500/backups/` before Phase 2. The backup file is NOT in the repo yet (`docs/aowe_f500_backup.rcfgx` does not exist); the user must place the `.rcfgx`/`.rcg` backup there (or confirm no backup is available), and the file must be read before any config write is attempted.

### Phase 2: Standardized 15-Capture Matrix (`captures/<vendor>/<model>/`)

**Capture Topology Prerequisite (mandatory before any capture):**
A NIC in promiscuous mode on a switched link only sees broadcast/multicast and frames addressed to itself — NOT unicast video or telemetry replies between the proprietary sending processor and the cabinets. Therefore the processor -> cabinet link MUST be made visible to the capture NIC via either:
- a **passive Ethernet TAP** inserted inline between the sending processor's Ethernet port and Cabinet #1 (preferred), or
- a **managed switch with a mirror/SPAN port** mirroring the processor's port.

Connect the isolated capture NIC to the TAP monitor port / mirror port, enable promiscuous mode, and record the exact inline point, TAP/switch model, and ports in `devices/<vendor>/<model>/hardware_topology.md`. Do NOT start Phase 2 captures until a short test capture confirms unicast frames in BOTH directions (including processor -> cabinet video and cabinet -> processor replies) are visible through the capture NIC. Without this, `15_cabinet_telemetry.pcapng` cannot contain replies and video frames will be missing from every capture.

1. `01_black.pcapng` — Solid `#000000` (Sync EtherType, 60Hz period, baseline packet count)
2. `02_red.pcapng` — Solid `#FF0000` (Red channel offset & bytes-per-pixel)
3. `03_green.pcapng` — Solid `#00FF00` (Green channel offset -> `RGB`/`BGR`/`GRB`)
4. `04_blue.pcapng` — Solid `#0000FF` (Blue channel offset & bit depth)
5. `05_gray50.pcapng` — Solid `#808080` (Sending-card gamma LUT curve)
6. `06_top_left.pcapng` — `16x16` `#FFFFFF` block at `(0, 0)` (Cabinet 0 start offset)
7. `07_bottom_right.pcapng` — `16x16` `#FFFFFF` block at bottom-right corner (Last cabinet offset)
8. `08_cabinet_grid.pcapng` — Unique `(R, G, B)` tag per cabinet cell (Daisy-chain/snake ID mapping)
9. `09_brightness_step.pcapng` — Global brightness step `100% -> 50% -> 100%`
10. `10_cold_boot.pcapng` — Processor power OFF -> ON startup handshake/LUT burst
11. `11_topology_push.pcapng` — Screen connection `(StartX, StartY)` layout push + save
12. `12_config_push.pcapng` — Receiving-card hardware config file (`.rcfgx`/`.rcg`) push + save
13. `13_blackout_freeze.pcapng` — Hardware Blackout & Freeze toggle
14. `14_color_temp_gamma.pcapng` — Hardware RGB gain / color temperature & gamma write
15. `15_cabinet_telemetry.pcapng` — Bi-directional voltage/temperature/link status poll & reply

### Phase 3: Differential Protocol Extraction & Dissector (Agent Runs)
1. Run `core/query_pcap.ts` across all 15 captures (`<= 30 lines` per command).
2. Populate `devices/<vendor>/<model>/protocol_spec.md`, `device.json`, and `dissector.lua`.
3. Prompt user to run `/new` before Phase 4.

### Phase 4: Device Plugin Implementation & Verification (User Swaps Cable -> Agent Runs)
1. Implement `devices/<vendor>/<model>/codec.ts` adhering to `L2DeviceCodec`.
2. Disconnect the proprietary processor and plug the isolated laptop NIC directly into Cabinet #1.
3. Verify via `core/stream_engine.ts` (which auto-runs `scripts/nic_led_mode.ps1` on start and `scripts/nic_normal_mode.ps1` on `SIGINT`):
   - Solid color replay & 60Hz JPEG/video streaming across arbitrary `--cols` / `--rows` grids (`--sweep` test).
   - Blank receiving-card provisioning (`--provision`) and live telemetry polling (`--monitor`).
